if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js");

// ⚠️ COLLE TON URL FIREBASE ICI (sans slash à la fin)
const DB_URL = "https://esgis-connect-default-rtdb.europe-west1.firebasedatabase.app";

let user = JSON.parse(localStorage.getItem("esgis_user") || "null");
let tempAvatar = "", currentChannel = "general", lastHash = "", lastMsgCount = 0;
let mediaRecorder = null, audioChunks = new Array(), isRecording = false, deferredPrompt = null;

// Compression automatique d'image (150px pour avatar, 700px pour photo/story)
function compressImage(file, maxSize, callback) {
  const reader = new FileReader();
  reader.onload = e => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas");
      let w = img.width, h = img.height;
      if (w > maxSize || h > maxSize) {
        if (w > h) { h = Math.round(h * maxSize / w); w = maxSize; }
        else { w = Math.round(w * maxSize / h); h = maxSize; }
      }
      c.width = w; c.height = h;
      c.getContext("2d").drawImage(img, 0, 0, w, h);
      callback(c.toDataURL("image/jpeg", 0.72));
    };
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
}

function previewAvatar(inp) {
  if (!inp.files[0]) return;
  compressImage(inp.files[0], 140, data => {
    tempAvatar = data;
    document.getElementById("avatar-preview").innerHTML = `<img src="${data}">`;
  });
}

function getAvatarColor(n) {
  const c = new Array("#ef4444", "#f97316", "#10b981", "#06b6d4", "#8b5cf6", "#ec4899");
  let s = 0; for (let i = 0; i < n.length; i++) s += n.charCodeAt(i);
  return c[s % c.length];
}

function init() {
  if (user) {
    document.getElementById("login-screen").style.display = "none";
    const badge = document.getElementById("user-badge");
    badge.innerHTML = user.avatar ? `<img src="${user.avatar}"> ${user.pseudo}` : user.pseudo;
    pingOnline(); loadStories(); loadMessages();
    setInterval(() => { pingOnline(); loadStories(); loadMessages(); }, 3000);
  }
}

function joinChat() {
  const p = document.getElementById("pseudo").value.trim().replace(/[.#$\[\]]/g, "");
  if (!p) return alert("Entre ton prénom ou pseudo !");
  user = { pseudo: p, filiere: document.getElementById("filiere").value, campus: document.getElementById("campus").value, avatar: tempAvatar };
  localStorage.setItem("esgis_user", JSON.stringify(user)); init();
}

function logout() { if (confirm("Changer de profil ou de photo ?")) { localStorage.removeItem("esgis_user"); location.reload(); } }

function enableNotifs() {
  if (!("Notification" in window)) return alert("Notifications non supportées sur ce navigateur.");
  Notification.requestPermission().then(p => {
    if (p === "granted") { document.getElementById("notif-btn").textContent = "🔔 Activées"; new Notification("ESGIS Connect", { body: "Notifications activées !" }); }
  });
}

function playPing() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.frequency.value = 620; gain.gain.value = 0.08;
    osc.connect(gain); gain.connect(ctx.destination);
    osc.start(); osc.stop(ctx.currentTime + 0.12);
  } catch (e) {}
}

async function pingOnline() {
  if (!user || DB_URL.includes("VOTRE_URL")) return;
  const clean = DB_URL.replace(/\/$/, "");
  await fetch(`${clean}/online/${user.pseudo}.json`, { method: "PUT", body: JSON.stringify(Date.now()) });
  const res = await fetch(`${clean}/online.json`);
  const data = await res.json();
  if (data) {
    const now = Date.now();
    const active = Object.values(data).filter(t => now - t < 20000).length;
    document.getElementById("online-count").textContent = `${Math.max(1, active)} en ligne`;
  }
}
async function uploadStory(inp) {
  if (!inp.files[0] || !user) return;
  const caption = prompt("Ajouter une légende à ta story (optionnel) :") || "";
  compressImage(inp.files[0], 650, async data => {
    const clean = DB_URL.replace(/\/$/, "");
    await fetch(`${clean}/stories.json`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ author: user.pseudo, avatar: user.avatar || "", img: data, caption, ts: Date.now() })
    });
    loadStories();
  });
}

async function loadStories() {
  if (DB_URL.includes("VOTRE_URL")) return;
  const clean = DB_URL.replace(/\/$/, "");
  const res = await fetch(`${clean}/stories.json`);
  const data = await res.json();
  const bar = document.getElementById("stories-bar");
  bar.innerHTML = `<div class="story-item" onclick="document.getElementById('story-input').click()"><div class="story-ring add">+</div><span class="story-name">Ma Story</span></div>`;
  if (!data) return;
  const now = Date.now();
  Object.entries(data).forEach(([id, s]) => {
    if (now - s.ts > 86400000) { fetch(`${clean}/stories/${id}.json`, { method: "DELETE" }); return; } // Expire après 24h
    const item = document.createElement("div"); item.className = "story-item";
    const avHtml = s.avatar ? `<img src="${s.avatar}">` : `<div class="story-av" style="color:${getAvatarColor(s.author)}">${s.author.slice(0,2)}</div>`;
    item.innerHTML = `<div class="story-ring">${avHtml}</div><span class="story-name">${s.author}</span>`;
    item.onclick = () => {
      document.getElementById("sv-author").textContent = s.author;
      document.getElementById("sv-img").src = s.img;
      document.getElementById("sv-caption").textContent = s.caption || "";
      document.getElementById("story-viewer").style.display = "flex";
    };
    bar.appendChild(item);
  });
}

function switchChannel(ch, btn) {
  currentChannel = ch; lastHash = ""; lastMsgCount = 0;
  document.getElementById("dm-banner").style.display = "none";
  document.querySelectorAll(".ch-btn").forEach(b => b.classList.remove("active"));
  if (btn) btn.classList.add("active");
  loadMessages();
}

function startDM(targetPseudo) {
  if (!user || targetPseudo === user.pseudo) return;
  const pair = [user.pseudo, targetPseudo].sort().join("_");
  currentChannel = "dm_" + pair; lastHash = ""; lastMsgCount = 0;
  document.querySelectorAll(".ch-btn").forEach(b => b.classList.remove("active"));
  document.getElementById("dm-banner").style.display = "flex";
  document.getElementById("dm-title").textContent = "✉️ Inbox privé avec " + targetPseudo;
  loadMessages();
}

function openInboxList(btn) {
  const target = prompt("Entre le pseudo exact de l'étudiant à inboxer (ou clique sur son nom dans le chat) :");
  if (target && target.trim()) startDM(target.trim());
}

async function loadMessages() {
  if (DB_URL.includes("VOTRE_URL") || isRecording) return;
  try {
    const clean = DB_URL.replace(/\/$/, "");
    const res = await fetch(`${clean}/channels/${currentChannel}.json`);
    const data = await res.json();
    const entries = data ? Object.entries(data) : new Array();
    const h = JSON.stringify(entries); if (h === lastHash) return;
    if (lastHash !== "" && entries.length > lastMsgCount) {
      const lastM = entries[entries.length - 1][1];
      if (user && lastM.author !== user.pseudo) {
        playPing();
        if (Notification.permission === "granted" && document.hidden) new Notification(lastM.author, { body: lastM.text || "📷 Photo / 🎤 Vocal" });
      }
    }
    lastHash = h; lastMsgCount = entries.length;

    const box = document.getElementById("messages"); box.innerHTML = "";
    entries.forEach(([id, m]) => {
      const me = user && m.author === user.pseudo;
      const row = document.createElement("div"); row.className = "msg-row " + (me ? "me" : "other");

      if (!me) {
        const av = document.createElement("div"); av.className = "avatar";
        av.onclick = () => startDM(m.author);
        if (m.avatar) av.innerHTML = `<img src="${m.avatar}">`;
        else { av.style.background = getAvatarColor(m.author); av.textContent = m.author.slice(0, 2); }
        row.appendChild(av);
      }

      const bub = document.createElement("div"); bub.className = "msg-bubble";
      if (!me) {
        const meta = document.createElement("div"); meta.className = "msg-meta";
        meta.innerHTML = `<span class="msg-author" onclick="startDM('${m.author}')">${m.author}</span><span class="inbox-tag" onclick="startDM('${m.author}')">✉️ Inbox</span>`;
        bub.appendChild(meta);
      }

      if (m.image) {
        const img = document.createElement("img"); img.className = "msg-img"; img.src = m.image;
        img.onclick = () => window.open(m.image);
        bub.appendChild(img);
      } else if (m.audio) {
        const aud = document.createElement("audio"); aud.controls = true; aud.setAttribute("playsinline", "");
        try {
          const parts = m.audio.split(","), mime = parts[0].match(/:(.*?);/)[1] || "audio/mp4";
          const bstr = atob(parts[1]); let n = bstr.length; const u8 = new Uint8Array(n);
          while (n--) u8[n] = bstr.charCodeAt(n);
          aud.src = URL.createObjectURL(new Blob(new Array(u8), { type: mime }));
        } catch (e) { aud.src = m.audio; }
        bub.appendChild(aud);
      } else {
        const txt = document.createElement("div"); txt.textContent = m.text + (m.edited ? " (modifié)" : ""); bub.appendChild(txt);
      }

      const tm = document.createElement("div"); tm.className = "msg-time"; tm.textContent = m.time; bub.appendChild(tm);

      if (me) {
        const act = document.createElement("div"); act.className = "msg-actions";
        if (!m.audio && !m.image) {
          const ed = document.createElement("span"); ed.textContent = "✏️"; ed.onclick = () => editMessage(id, m.text); act.appendChild(ed);
        }
        const del = document.createElement("span"); del.textContent = "🗑️"; del.onclick = () => deleteMessage(id); act.appendChild(del);
        bub.appendChild(act);
      }
      row.appendChild(bub); box.appendChild(row);
    });
    box.scrollTop = box.scrollHeight;
  } catch (e) {}
}

function sendPhoto(inp) {
  if (!inp.files[0]) return;
  compressImage(inp.files[0], 650, data => { sendMessage(null, data); inp.value = ""; });
}

async function sendMessage(audioData = null, imageData = null) {
  const inp = document.getElementById("msg-input"), text = inp.value.trim();
  if ((!text && !audioData && !imageData) || !user) return;
  const d = new Date(), time = String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  const payload = { author: user.pseudo, avatar: user.avatar || "", info: `${user.filiere} • ${user.campus}`, time };
  if (audioData) payload.audio = audioData;
  else if (imageData) payload.image = imageData;
  else { payload.text = text; inp.value = ""; }

  const clean = DB_URL.replace(/\/$/, "");
  await fetch(`${clean}/channels/${currentChannel}.json`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
  lastHash = ""; loadMessages();
}

async function editMessage(id, oldText) {
  const n = prompt("Modifier :", oldText);
  if (!n || !n.trim() || n.trim() === oldText) return;
  const clean = DB_URL.replace(/\/$/, "");
  await fetch(`${clean}/channels/${currentChannel}/${id}.json`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: n.trim(), edited: true }) });
  lastHash = ""; loadMessages();
}

async function deleteMessage(id) {
  if (!confirm("Supprimer ?")) return;
  const clean = DB_URL.replace(/\/$/, "");
  await fetch(`${clean}/channels/${currentChannel}/${id}.json`, { method: "DELETE" });
  lastHash = ""; loadMessages();
}

async function toggleVoice() {
  const btn = document.getElementById("mic-btn");
  if (!isRecording) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      let mime = "";
      const types = new Array("audio/mp4", "audio/webm;codecs=opus", "audio/webm");
      if (MediaRecorder.isTypeSupported) for (const t of types) if (MediaRecorder.isTypeSupported(t)) { mime = t; break; }
      mediaRecorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      audioChunks = new Array();
      mediaRecorder.ondataavailable = e => { if (e.data && e.data.size > 0) audioChunks.push(e.data); };
      mediaRecorder.onstop = () => {
        const cleanType = (mediaRecorder.mimeType || mime || "audio/mp4").split(";")[0];
        const reader = new FileReader();
        reader.onloadend = () => sendMessage(reader.result, null);
        reader.readAsDataURL(new Blob(audioChunks, { type: cleanType }));
        stream.getTracks().forEach(t => t.stop());
      };
      mediaRecorder.start(1000); isRecording = true; btn.classList.add("recording"); btn.textContent = "⏹️";
    } catch (e) { alert("Erreur micro : " + e.message); }
  } else {
    if (mediaRecorder && mediaRecorder.state !== "inactive") mediaRecorder.stop();
    isRecording = false; btn.classList.remove("recording"); btn.textContent = "🎤";
  }
}

window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); deferredPrompt = e; });
async function installApp() {
  if (deferredPrompt) { deferredPrompt.prompt(); deferredPrompt = null; }
  else alert("📲 iPhone : Partager > Sur l'écran d'accueil\n📲 Android : Menu ⋮ > Installer l'application");
}

init();
