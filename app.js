if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js");

// ⚠️ COLLE TON URL FIREBASE ICI (sans slash à la fin)
const DB_URL = "https://esgis-chat-default-rtdb.europe-west1.firebasedatabase.app"; // <--- MODIFIE ICI

let user = JSON.parse(localStorage.getItem("esgis_user") || "null");
let currentChannel = "general", lastHash = "", deferredPrompt = null;
let mediaRecorder = null, audioChunks = new Array(), isRecording = false;

function getAvatarColor(n) {
  const c = new Array("#ef4444", "#f97316", "#10b981", "#06b6d4", "#8b5cf6", "#ec4899");
  let s = 0; for (let i = 0; i < n.length; i++) s += n.charCodeAt(i);
  return c[s % c.length];
}

function init() {
  if (user) {
    document.getElementById("login-screen").style.display = "none";
    document.getElementById("user-badge").textContent = user.pseudo;
    loadMessages(); setInterval(loadMessages, 2500);
  }
}

function joinChat() {
  const p = document.getElementById("pseudo").value.trim();
  if (!p) return alert("Entre ton prénom ou pseudo !");
  user = { pseudo: p, filiere: document.getElementById("filiere").value, campus: document.getElementById("campus").value };
  localStorage.setItem("esgis_user", JSON.stringify(user)); init();
}

function logout() { if (confirm("Changer de pseudo ?")) { localStorage.removeItem("esgis_user"); location.reload(); } }

function switchChannel(ch, btn) {
  currentChannel = ch; lastHash = "";
  document.querySelectorAll(".ch-btn").forEach(b => b.classList.remove("active"));
  btn.classList.add("active"); loadMessages();
}

async function loadMessages() {
  if (!DB_URL || DB_URL.includes("VOTRE_URL") || isRecording) return;
  try {
    const cleanUrl = DB_URL.replace(/\/$/, "");
    const res = await fetch(`${cleanUrl}/channels/${currentChannel}.json`);
    const data = await res.json();
    const entries = data ? Object.entries(data) : new Array();
    const h = JSON.stringify(entries); if (h === lastHash) return; lastHash = h;

    const box = document.getElementById("messages"); box.innerHTML = "";
    entries.forEach(([id, m]) => {
      const me = user && m.author === user.pseudo;
      const row = document.createElement("div"); row.className = "msg-row " + (me ? "me" : "other");

      if (!me) {
        const av = document.createElement("div"); av.className = "avatar";
        av.style.background = getAvatarColor(m.author); av.textContent = m.author.slice(0, 2);
        row.appendChild(av);
      }

      const bub = document.createElement("div"); bub.className = "msg-bubble";
      if (!me) {
        const meta = document.createElement("div"); meta.className = "msg-meta";
        meta.innerHTML = `<span class="msg-author">${m.author}</span><span class="msg-badge">${m.info}</span>`;
        bub.appendChild(meta);
      }

      if (m.audio) {
        const aud = document.createElement("audio");
        aud.controls = true; aud.preload = "metadata"; aud.setAttribute("playsinline", "");
        try {
          const parts = m.audio.split(",");
          const mime = parts[0].match(/:(.*?);/)[1] || "audio/mp4";
          const bstr = atob(parts[1]); let n = bstr.length;
          const u8arr = new Uint8Array(n);
          while (n--) u8arr[n] = bstr.charCodeAt(n);
          aud.src = URL.createObjectURL(new Blob(new Array(u8arr), { type: mime }));
        } catch (e) { aud.src = m.audio; }
        bub.appendChild(aud);
      } else {
        const txt = document.createElement("div");
        txt.textContent = m.text + (m.edited ? " (modifié)" : "");
        bub.appendChild(txt);
      }

      const tm = document.createElement("div"); tm.className = "msg-time"; tm.textContent = m.time; bub.appendChild(tm);

      if (me) {
        const act = document.createElement("div"); act.className = "msg-actions";
        if (!m.audio) {
          const ed = document.createElement("span"); ed.textContent = "✏️ Modifier";
          ed.onclick = () => editMessage(id, m.text); act.appendChild(ed);
        }
        const del = document.createElement("span"); del.textContent = "🗑️ Suppr";
        del.onclick = () => deleteMessage(id); act.appendChild(del);
        bub.appendChild(act);
      }
      row.appendChild(bub); box.appendChild(row);
    });
    box.scrollTop = box.scrollHeight;
  } catch (e) {}
}

async function sendMessage(audioData = null) {
  const inp = document.getElementById("msg-input"), text = inp.value.trim();
  if ((!text && !audioData) || !user) return;
  if (!DB_URL || DB_URL.includes("VOTRE_URL")) return alert("❌ Colle ton URL Firebase dans app.js !");

  const d = new Date(), time = String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  const payload = { author: user.pseudo, info: `${user.filiere} • ${user.campus}`, time: time };
  if (audioData) payload.audio = audioData; else { payload.text = text; inp.value = ""; }

  try {
    const cleanUrl = DB_URL.replace(/\/$/, "");
    const res = await fetch(`${cleanUrl}/channels/${currentChannel}.json`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload)
    });
    if (!res.ok) return alert("❌ Erreur Firebase (" + res.status + ")");
    lastHash = ""; loadMessages();
  } catch (e) { alert("❌ Erreur réseau : " + e.message); }
}

async function editMessage(id, oldText) {
  const newText = prompt("Modifier ton message :", oldText);
  if (!newText || newText.trim() === "" || newText.trim() === oldText) return;
  const cleanUrl = DB_URL.replace(/\/$/, "");
  await fetch(`${cleanUrl}/channels/${currentChannel}/${id}.json`, {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: newText.trim(), edited: true })
  });
  lastHash = ""; loadMessages();
}

async function deleteMessage(id) {
  if (!confirm("Supprimer ce message ?")) return;
  const cleanUrl = DB_URL.replace(/\/$/, "");
  await fetch(`${cleanUrl}/channels/${currentChannel}/${id}.json`, { method: "DELETE" });
  lastHash = ""; loadMessages();
}

async function toggleVoice() {
  const btn = document.getElementById("mic-btn");
  if (!isRecording) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      let mimeType = "";
      const types = new Array("audio/mp4", "audio/webm;codecs=opus", "audio/webm");
      if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported) {
        for (const t of types) { if (MediaRecorder.isTypeSupported(t)) { mimeType = t; break; } }
      }
      mediaRecorder = mimeType ? new MediaRecorder(stream, { mimeType: mimeType }) : new MediaRecorder(stream);
      audioChunks = new Array();
      mediaRecorder.ondataavailable = e => { if (e.data && e.data.size > 0) audioChunks.push(e.data); };
      mediaRecorder.onstop = () => {
        const cleanType = (mediaRecorder.mimeType || mimeType || "audio/mp4").split(";")[0];
        const blob = new Blob(audioChunks, { type: cleanType });
        const reader = new FileReader();
        reader.onloadend = () => sendMessage(reader.result);
        reader.readAsDataURL(blob);
        stream.getTracks().forEach(t => t.stop());
      };
      mediaRecorder.start(1000);
      isRecording = true; btn.classList.add("recording"); btn.textContent = "⏹️";
    } catch (e) { alert("Erreur micro : " + e.message); }
  } else {
    if (mediaRecorder && mediaRecorder.state !== "inactive") mediaRecorder.stop();
    isRecording = false; btn.classList.remove("recording"); btn.textContent = "🎤";
  }
}

window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); deferredPrompt = e; });
async function installApp() {
  if (deferredPrompt) {
    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === "accepted") document.getElementById("install-btn").style.display = "none";
    deferredPrompt = null;
  } else {
    alert("📲 Pour installer ESGIS Connect :\n\n• iPhone (Safari) : Partager > Sur l'écran d'accueil.\n• Android (Chrome) : Menu ⋮ > Installer l'application.");
  }
}

init();
