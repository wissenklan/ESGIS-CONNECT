if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js");

// ⚠️ COLLE TON URL FIREBASE ICI (sans slash à la fin)
const DB_URL = "https://esgis-chat-default-rtdb.europe-west1.firebasedatabase.app";

let user = JSON.parse(localStorage.getItem("esgis_user") || "null");
let currentChannel = "general", lastHash = "", deferredPrompt;
let isRecording = false, audioCtx = null, mediaStream = null, processor = null, pcmChunks = [];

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
  if (DB_URL.includes("VOTRE_URL") || isRecording) return;
  try {
    const res = await fetch(`${DB_URL}/channels/${currentChannel}.json`);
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
        aud.controls = true;
        aud.setAttribute("playsinline", "");
        try {
          const parts = m.audio.split(",");
          const mime = parts[0].match(/:(.*?);/)[1] || "audio/wav";
          const bstr = atob(parts[1]);
          let n = bstr.length;
          const u8arr = new Uint8Array(n);
          while (n--) u8arr[n] = bstr.charCodeAt(n);
          aud.src = URL.createObjectURL(new Blob([u8arr], { type: mime }));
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
          ed.onclick = () => editMessage(id, m.text);
          act.appendChild(ed);
        }
        const del = document.createElement("span"); del.textContent = "🗑️ Suppr";
        del.onclick = () => deleteMessage(id);
        act.appendChild(del);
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
  if (DB_URL.includes("VOTRE_URL")) return alert("Colle ton URL Firebase dans app.js !");

  const d = new Date(), time = String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  const payload = { author: user.pseudo, info: `${user.filiere} • ${user.campus}`, time };
  if (audioData) payload.audio = audioData; else { payload.text = text; inp.value = ""; }

  await fetch(`${DB_URL}/channels/${currentChannel}.json`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload)
  });
  lastHash = ""; loadMessages();
}

async function editMessage(id, oldText) {
  const newText = prompt("Modifier ton message :", oldText);
  if (!newText || newText.trim() === "" || newText.trim() === oldText) return;
  await fetch(`${DB_URL}/channels/${currentChannel}/${id}.json`, {
    method: "PATCH", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: newText.trim(), edited: true })
  });
  lastHash = ""; loadMessages();
}

async function deleteMessage(id) {
  if (!confirm("Supprimer ce message pour tout le monde ?")) return;
  await fetch(`${DB_URL}/channels/${currentChannel}/${id}.json`, { method: "DELETE" });
  lastHash = ""; loadMessages();
}

// Encodeur WAV universel (compatible iPhone Safari + Android Chrome + PC)
function encodeWAV(chunks, sampleRate) {
  let len = chunks.reduce((acc, c) => acc + c.length, 0);
  const ratio = Math.max(1, Math.floor(sampleRate / 16000)); // Compression 16kHz légère
  const newLen = Math.floor(len / ratio);
  const buffer = new ArrayBuffer(44 + newLen * 2);
  const view = new DataView(buffer);
  const writeStr = (o, s) => { for (let i = 0; i < s.length; i++) view.setUint8(o + i, s.charCodeAt(i)); };

  writeStr(0, "RIFF"); view.setUint32(4, 36 + newLen * 2, true); writeStr(8, "WAVE");
  writeStr(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
  view.setUint16(22, 1, true); view.setUint32(24, Math.floor(sampleRate / ratio), true);
  view.setUint32(28, Math.floor(sampleRate / ratio) * 2, true); view.setUint16(32, 2, true);
  view.setUint16(34, 16, true); writeStr(36, "data"); view.setUint32(40, newLen * 2, true);

  let offset = 44, pos = 0, count = 0;
  for (let c of chunks) {
    for (let i = 0; i < c.length; i++) {
      if (count % ratio === 0 && offset < buffer.byteLength) {
        let s = Math.max(-1, Math.min(1, c[i]));
        view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
        offset += 2;
      }
      count++;
    }
  }
  return new Blob([view], { type: "audio/wav" });
}

async function toggleVoice() {
  const btn = document.getElementById("mic-btn");
  if (!isRecording) {
    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      audioCtx = new AudioContext();
      if (audioCtx.state === "suspended") await audioCtx.resume();

      const source = audioCtx.createMediaStreamSource(mediaStream);
      processor = audioCtx.createScriptProcessor(4096, 1, 1);
      pcmChunks = [];

      processor.onaudioprocess = e => {
        if (isRecording) pcmChunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
      };

      source.connect(processor);
      processor.connect(audioCtx.destination);
      isRecording = true;
      btn.classList.add("recording");
      btn.textContent = "⏹️";
    } catch (e) {
      alert("Impossible d'accéder au micro. Vérifie les autorisations de ton navigateur.");
    }
  } else {
    isRecording = false;
    btn.classList.remove("recording");
    btn.textContent = "🎤";
    processor.disconnect();
    mediaStream.getTracks().forEach(t => t.stop());

    const wavBlob = encodeWAV(pcmChunks, audioCtx.sampleRate);
    audioCtx.close();
    const reader = new FileReader();
    reader.onloadend = () => sendMessage(reader.result);
    reader.readAsDataURL(wavBlob);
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
