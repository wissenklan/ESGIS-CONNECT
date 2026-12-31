if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js"));
}

// ⚠️ COLLE TON URL FIREBASE ICI (sans slash à la fin)
const DB_URL = "https://esgis-connect-default-rtdb.europe-west1.firebasedatabase.app";

let user = JSON.parse(localStorage.getItem("esgis_user") || "null");
let tempAvatar = "", currentChannel = "general", lastHash = "", lastMsgCount = 0;
let mediaRecorder = null, audioChunks = new Array(), isRecording = false, deferredPrompt = null;
let currentDMPartner = "", viewedProfilePseudo = "", activeStoryId = "", activeStoryData = null;
let pc = null, localStream = null, activeCallId = null, incomingCallData = null;

const rtcConfig = {
  iceServers: new Array({
    urls: "stun:" + "stun" + "." + "l" + "." + "google" + "." + "com" + ":19302"
  })
};

const themes = new Array("bg-cyber", "bg-matrix", "bg-nebula", "bg-circuit", "bg-carbon");
let themeIdx = parseInt(localStorage.getItem("esgis_theme") || "0", 10);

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
  applyTheme();
  updateOnlineStatus();
  window.addEventListener("online", syncOfflineMessages);
  window.addEventListener("offline", updateOnlineStatus);

  if (user) {
    document.getElementById("login-screen").style.display = "none";
    const badge = document.getElementById("user-badge");
    badge.innerHTML = user.avatar ? `<img src="${user.avatar}"> ${user.pseudo}` : user.pseudo;
    registerDirectory(); pingOnline(); loadStories(); loadMessages();
    setInterval(() => { pingOnline(); loadStories(); loadMessages(); checkIncomingCalls(); }, 3000);
  }
}

function updateOnlineStatus() {
  const bar = document.getElementById("offline-bar");
  if (bar) bar.style.display = navigator.onLine ? "none" : "block";
}

async function joinChat() {
  try {
    const pEl = document.getElementById("pseudo");
    const eEl = document.getElementById("email");
    const phEl = document.getElementById("phone");
    const p = pEl ? pEl.value.trim().replace(/[.#$\[\]]/g, "") : "";
    const email = eEl ? eEl.value.trim().toLowerCase() : "";
    const phone = phEl ? phEl.value.trim().replace(/\s+/g, "") : "";

    if (!p || (!email && !phone)) {
      alert("Entre ton pseudo ainsi que ton Gmail ou ton numéro !");
      return;
    }

    user = {
      pseudo: p,
      email: email,
      phone: phone,
      filiere: document.getElementById("filiere").value,
      campus: document.getElementById("campus").value,
      avatar: tempAvatar || ""
    };

    localStorage.setItem("esgis_user", JSON.stringify(user));
    document.getElementById("login-screen").style.display = "none";
    init();
    registerDirectory();
  } catch (err) {
    alert("Erreur : " + err.message);
  }
}


async function registerDirectory() {
  if (!user || !navigator.onLine || DB_URL.includes("VOTRE_URL")) return;
  try {
    const clean = DB_URL.replace(/\/$/, "");
    await fetch(`${clean}/users/${user.pseudo}.json`, {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pseudo: user.pseudo, email: user.email, phone: user.phone, filiere: user.filiere, campus: user.campus, avatar: user.avatar || "" })
    });
  } catch (e) {}
}


function logout() { if (confirm("Changer de profil ou de photo ?")) { localStorage.removeItem("esgis_user"); location.reload(); } }
function enableNotifs() {
  playPing();
  if (!("Notification" in window)) return;
  Notification.requestPermission().then(p => {
    if (p === "granted") {
      document.getElementById("notif-btn").textContent = "🔔 OK";
      navigator.serviceWorker.ready.then(reg => {
        reg.showNotification("⚡ KLAN-CONNECT", { body: "Notifications et son activés !" });
      });
    }
  });
}

function playPing() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const ctx = new AudioCtx();
    if (ctx.state === "suspended") ctx.resume();
    const notes = new Array(659.25, 987.77);
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator(), gain = ctx.createGain();
      const start = ctx.currentTime + i * 0.11;
      osc.type = "triangle";
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.35, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.35);
      osc.connect(gain); gain.connect(ctx.destination);
      osc.start(start); osc.stop(start + 0.36);
    });
    if (navigator.vibrate) navigator.vibrate(new Array(120, 60, 120));
  } catch (e) {}
}

async function pingOnline() {
  if (!user || !navigator.onLine || DB_URL.includes("VOTRE_URL")) return;
  try {
    const clean = DB_URL.replace(/\/$/, "");
    await fetch(`${clean}/online/${user.pseudo}.json`, { method: "PUT", body: JSON.stringify(Date.now()) });
    const res = await fetch(`${clean}/online.json`);
    const data = await res.json();
    if (data) {
      const now = Date.now();
      const active = Object.values(data).filter(t => now - t < 20000).length;
      document.getElementById("online-count").textContent = `${Math.max(1, active)} en ligne`;
    }
  } catch (e) {}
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
  const bar = document.getElementById("stories-bar");
  const renderStories = data => {
    bar.innerHTML = `<div class="story-item" onclick="document.getElementById('story-input').click()"><div class="story-ring add">+</div><span class="story-name">Ma Story</span></div>`;
    if (!data) return;
    const now = Date.now();
    Object.entries(data).forEach(([id, s]) => {
      if (now - s.ts > 86400000) return;
      const item = document.createElement("div"); item.className = "story-item";
      const avHtml = s.avatar ? `<img src="${s.avatar}">` : `<div class="story-av" style="color:${getAvatarColor(s.author)}">${s.author.slice(0,2)}</div>`;
      item.innerHTML = `<div class="story-ring">${avHtml}</div><span class="story-name">${s.author}</span>`;
      item.onclick = () => openStory(id, s);
      bar.appendChild(item);
    });
  };
  const cachedStories = localStorage.getItem("klan_stories_cache");
  if (cachedStories) renderStories(JSON.parse(cachedStories));
  if (!navigator.onLine || DB_URL.includes("VOTRE_URL")) return;
  try {
    const clean = DB_URL.replace(/\/$/, "");
    const res = await fetch(`${clean}/stories.json`);
    const data = await res.json();
    localStorage.setItem("klan_stories_cache", JSON.stringify(data || {}));
    renderStories(data);
  } catch (e) {}
}

async function openStory(id, s) {
  activeStoryId = id; activeStoryData = s;
  const clean = DB_URL.replace(/\/$/, "");
  document.getElementById("sv-author").textContent = s.author;
  document.getElementById("sv-img").src = s.img;
  document.getElementById("sv-caption").textContent = s.caption || "";
  document.getElementById("sv-del").style.display = (user && s.author === user.pseudo) ? "inline" : "none";
  document.getElementById("story-viewer").style.display = "flex";
  if (user && s.author !== user.pseudo && navigator.onLine) {
    await fetch(`${clean}/stories/${id}/views/${user.pseudo}.json`, { method: "PUT", body: "true" });
  }
  refreshStoryMeta();
}

async function refreshStoryMeta() {
  if (!activeStoryId || !navigator.onLine) return;
  const clean = DB_URL.replace(/\/$/, "");
  const res = await fetch(`${clean}/stories/${activeStoryId}.json`);
  const s = await res.json();
  if (!s) return;
  const views = s.views ? Object.keys(s.views) : new Array();
  const reacts = s.reactions ? Object.entries(s.reactions) : new Array();
  document.getElementById("sv-views").textContent = `👁️ ${views.length} vue(s)` + (views.length ? ` (${views.join(", ")})` : "");
  document.getElementById("sv-react-list").textContent = reacts.map(([u, e]) => `${u}: ${e}`).join(" • ");
}

async function reactStory(emoji) {
  if (!activeStoryId || !user || !navigator.onLine) return;
  const clean = DB_URL.replace(/\/$/, "");
  await fetch(`${clean}/stories/${activeStoryId}/reactions/${user.pseudo}.json`, {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(emoji)
  });
  refreshStoryMeta();
}

async function deleteCurrentStory() {
  if (!activeStoryId || !confirm("Supprimer cette story ?")) return;
  const clean = DB_URL.replace(/\/$/, "");
  await fetch(`${clean}/stories/${activeStoryId}.json`, { method: "DELETE" });
  closeStory(); loadStories();
}

function closeStory() {
  document.getElementById("story-viewer").style.display = "none";
  activeStoryId = ""; activeStoryData = null;
}
function switchChannel(ch, btn) {
  currentChannel = ch; lastHash = ""; lastMsgCount = 0; currentDMPartner = "";
  document.getElementById("dm-banner").style.display = "none";
  document.querySelectorAll(".ch-btn").forEach(b => b.classList.remove("active"));
  if (btn) btn.classList.add("active");
  loadMessages();
}

function startDM(targetPseudo) {
  if (!user || targetPseudo === user.pseudo) return;
  currentDMPartner = targetPseudo;
  const pair = new Array(user.pseudo, targetPseudo).sort().join("_");
  currentChannel = "dm_" + pair; lastHash = ""; lastMsgCount = 0;
  document.querySelectorAll(".ch-btn").forEach(b => b.classList.remove("active"));
  document.getElementById("dm-banner").style.display = "flex";
  document.getElementById("dm-title").textContent = "✉️ " + targetPseudo;
  loadMessages();
}

async function loadMessages() {
  if (!DB_URL || DB_URL.includes("VOTRE_URL") || isRecording || currentChannel === "contacts_view") return;
  const cacheKey = "esgis_cache_" + currentChannel;
  const cached = localStorage.getItem(cacheKey);
  if (cached && lastHash === "") renderMessageList(JSON.parse(cached));
  if (!navigator.onLine) return;

  try {
    const clean = DB_URL.replace(/\/$/, "");
    const res = await fetch(`${clean}/channels/${currentChannel}.json`);
    const data = await res.json();
    const entries = data ? Object.entries(data) : new Array();
    const h = JSON.stringify(entries);
    if (h === lastHash) return;

    if (lastHash !== "" && entries.length > lastMsgCount) {
      const lastM = entries[entries.length - 1][1];
      if (user && lastM.author !== user.pseudo) {
        playPing();
        if (Notification.permission === "granted" && document.hidden) {
          navigator.serviceWorker.ready.then(reg => {
            reg.showNotification("⚡ " + lastM.author, { body: lastM.text || "📷 Photo / 🎤 Vocal" });
          });
        }
      }
    }
    lastHash = h; lastMsgCount = entries.length;
    localStorage.setItem(cacheKey, h);
    renderMessageList(entries);
  } catch (e) {}
}

function renderMessageList(entries) {
  const box = document.getElementById("messages");
  box.innerHTML = "";
  entries.forEach(([id, m]) => {
    const me = user && m.author === user.pseudo;
    const row = document.createElement("div"); row.className = "msg-row " + (me ? "me" : "other");

    if (!me) {
      const av = document.createElement("div"); av.className = "avatar";
      av.onclick = () => openUserProfile(m.author);
      if (m.avatar) av.innerHTML = `<img src="${m.avatar}">`;
      else { av.style.background = getAvatarColor(m.author); av.textContent = m.author.slice(0, 2); }
      row.appendChild(av);
    }

    const bub = document.createElement("div"); bub.className = "msg-bubble";
    if (!me) {
      const meta = document.createElement("div"); meta.className = "msg-meta";
      const authSpan = document.createElement("span"); authSpan.className = "msg-author";
      authSpan.textContent = m.author; authSpan.onclick = () => openUserProfile(m.author);
      const inbSpan = document.createElement("span"); inbSpan.className = "inbox-tag";
      inbSpan.textContent = "✉️ Inbox"; inbSpan.onclick = () => startDM(m.author);
      meta.appendChild(authSpan); meta.appendChild(inbSpan);
      bub.appendChild(meta);
    }

    if (m.image) {
      const img = document.createElement("img"); img.className = "msg-img"; img.src = m.image;
      img.onclick = () => window.open(m.image); bub.appendChild(img);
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
      const txt = document.createElement("div");
      txt.textContent = m.text + (m.edited ? " (modifié)" : "");
      bub.appendChild(txt);
    }

    const tm = document.createElement("div"); tm.className = "msg-time";
    tm.textContent = m.pending ? "⏳ En attente de réseau..." : m.time;
    bub.appendChild(tm);

    if (me && !m.pending) {
      const act = document.createElement("div"); act.className = "msg-actions";
      if (!m.audio && !m.image) { const ed = document.createElement("span"); ed.textContent = "✏️"; ed.onclick = () => editMessage(id, m.text); act.appendChild(ed); }
      const del = document.createElement("span"); del.textContent = "🗑️"; del.onclick = () => deleteMessage(id); act.appendChild(del);
      bub.appendChild(act);
    }
    row.appendChild(bub); box.appendChild(row);
  });
  box.scrollTop = box.scrollHeight;
}
function sendPhoto(inp) {
  if (!inp.files[0]) return;
  compressImage(inp.files[0], 650, data => { sendMessage(null, data); inp.value = ""; });
}

async function sendMessage(audioData = null, imageData = null) {
  const inp = document.getElementById("msg-input"), text = inp.value.trim();
  if ((!text && !audioData && !imageData) || !user) return;
  const d = new Date(), time = String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  const payload = { author: user.pseudo, avatar: user.avatar || "", info: `${user.filiere} • ${user.campus}`, time: time };
  if (audioData) payload.audio = audioData;
  else if (imageData) payload.image = imageData;
  else { payload.text = text; inp.value = ""; }

  try {
    if (!navigator.onLine) throw new Error();
    const clean = DB_URL.replace(/\/$/, "");
    const res = await fetch(`${clean}/channels/${currentChannel}.json`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error();
    lastHash = ""; loadMessages();
  } catch (e) {
    const outbox = JSON.parse(localStorage.getItem("esgis_outbox") || "[]");
    outbox.push({ channel: currentChannel, payload });
    localStorage.setItem("esgis_outbox", JSON.stringify(outbox));
    const cacheKey = "esgis_cache_" + currentChannel;
    const cached = JSON.parse(localStorage.getItem(cacheKey) || "[]");
    cached.push(new Array("temp_" + Date.now(), { ...payload, pending: true }));
    renderMessageList(cached);
  }
}

async function syncOfflineMessages() {
  updateOnlineStatus();
  const outbox = JSON.parse(localStorage.getItem("esgis_outbox") || "[]");
  if (!outbox.length) return;
  localStorage.removeItem("esgis_outbox");
  const clean = DB_URL.replace(/\/$/, "");
  for (const item of outbox) {
    await fetch(`${clean}/channels/${item.channel}.json`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(item.payload)
    });
  }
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

async function openContacts(btn) {
  currentChannel = "contacts_view"; lastHash = "contacts";
  document.getElementById("dm-banner").style.display = "none";
  document.querySelectorAll(".ch-btn").forEach(b => b.classList.remove("active"));
  if (btn) btn.classList.add("active");
  const box = document.getElementById("messages");
  box.innerHTML = `
    <div style="background:var(--card); padding:14px; border-radius:14px; border:1px solid var(--brd); margin-bottom:12px;">
      <strong style="font-size:14px;">➕ Ajouter un contact KLAN-CONNECT</strong>
      <input id="search-contact" type="text" placeholder="Entre son Gmail ou son numéro (+228...)" style="margin:10px 0;">
      <button class="btn-primary" style="padding:10px;" onclick="searchAndAddContact()">Rechercher & Ajouter</button>
    </div>
    <div id="contacts-list"></div>
  `;
  renderContactsList();
}

async function searchAndAddContact() {
  const query = document.getElementById("search-contact").value.trim().toLowerCase().replace(/\s+/g, "");
  if (!query) return;
  if (!navigator.onLine) return alert("Connexion requise pour rechercher un membre.");
  const clean = DB_URL.replace(/\/$/, "");
  const res = await fetch(`${clean}/users.json`);
  const users = await res.json();
  if (!users) return alert("Aucun membre trouvé.");
  const found = Object.values(users).find(u => (u.email && u.email.toLowerCase() === query) || (u.phone && u.phone.replace(/\s+/g, "").includes(query)));
  if (!found) return alert("❌ Aucun membre inscrit avec ce Gmail ou ce numéro.");
  if (found.pseudo === user.pseudo) return alert("C'est ton propre profil !");
  const contacts = JSON.parse(localStorage.getItem("esgis_contacts") || "[]");
  if (!contacts.some(c => c.pseudo === found.pseudo)) {
    contacts.push(found);
    localStorage.setItem("esgis_contacts", JSON.stringify(contacts));
  }
  alert(`✅ ${found.pseudo} ajouté à tes contacts !`);
  renderContactsList();
}

function renderContactsList() {
  const listEl = document.getElementById("contacts-list");
  if (!listEl) return;
  const contacts = JSON.parse(localStorage.getItem("esgis_contacts") || "[]");
  if (!contacts.length) {
    listEl.innerHTML = `<p style="text-align:center; color:var(--mut); font-size:13px;">Aucun contact enregistré.</p>`;
    return;
  }
  listEl.innerHTML = "";
  contacts.forEach(c => {
    const card = document.createElement("div"); card.className = "contact-card";
    card.innerHTML = `
      <div class="contact-info" style="cursor:pointer;" onclick="openUserProfile('${c.pseudo}')">
        <strong>${c.pseudo} <span style="font-size:11px; color:#38bdf8;">(${c.filiere})</span></strong>
        <span class="contact-sub">${c.email || ""} ${c.phone ? "• " + c.phone : ""}</span>
      </div>
      <div class="call-btns">
        <button class="call-icon" style="background:#334155;" onclick="openUserProfile('${c.pseudo}')">👤</button>
        <button class="call-icon" style="background:#2563eb;" onclick="startDM('${c.pseudo}')">✉️ Inbox</button>
      </div>
    `;
    listEl.appendChild(card);
  });
}
function saveCallLog(partner, typeLabel) {
  const logs = JSON.parse(localStorage.getItem("esgis_call_logs") || "[]");
  const d = new Date();
  const dateStr = d.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" }) + " à " +
    String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  logs.unshift({ partner, type: typeLabel, date: dateStr });
  localStorage.setItem("esgis_call_logs", JSON.stringify(logs.slice(0, 50)));
}

async function openUserProfile(targetPseudo) {
  if (!targetPseudo) return;
  viewedProfilePseudo = targetPseudo;
  const modal = document.getElementById("profile-modal");
  modal.style.display = "flex";
  document.getElementById("pm-name").textContent = targetPseudo;
  document.getElementById("pm-sub").textContent = "Membre KLAN-CONNECT";
  const avEl = document.getElementById("pm-av");
  avEl.innerHTML = ""; avEl.style.background = getAvatarColor(targetPseudo);
  avEl.textContent = targetPseudo.slice(0, 2).toUpperCase();

  document.getElementById("pm-dm").onclick = () => { modal.style.display = "none"; startDM(targetPseudo); };
  document.getElementById("pm-audio").onclick = () => { modal.style.display = "none"; startDM(targetPseudo); startCall(false); };
  document.getElementById("pm-video").onclick = () => { modal.style.display = "none"; startDM(targetPseudo); startCall(true); };

  if (navigator.onLine && !DB_URL.includes("VOTRE_URL")) {
    try {
      const clean = DB_URL.replace(/\/$/, "");
      const res = await fetch(`${clean}/users/${targetPseudo}.json`);
      const u = await res.json();
      if (u) {
        const infos = [`🎓 ${u.filiere || "Étudiant"} • ${u.campus || "ESGIS"}`];
        if (u.email) infos.push(`📧 ${u.email}`);
        if (u.phone) infos.push(`📱 ${u.phone}`);
        document.getElementById("pm-sub").innerHTML = infos.join("<br>");
        if (u.avatar) avEl.innerHTML = `<img src="${u.avatar}">`;
      }
    } catch (e) {}
  }
  switchProfTab("media");
}

async function switchProfTab(tab) {
  document.getElementById("tab-media").classList.toggle("active", tab === "media");
  document.getElementById("tab-calls").classList.toggle("active", tab === "calls");
  const content = document.getElementById("pm-content");

  if (tab === "calls") {
    const logs = JSON.parse(localStorage.getItem("esgis_call_logs") || "[]").filter(l => l.partner === viewedProfilePseudo);
    content.innerHTML = logs.length
      ? logs.map(l => `<div class="call-log-item"><span>${l.type}</span><span style="color:var(--mut); font-size:11px;">${l.date}</span></div>`).join("")
      : `<p style="text-align:center; color:var(--mut); padding:24px; font-size:13px;">Aucun appel avec ${viewedProfilePseudo}.</p>`;
    return;
  }

  content.innerHTML = `<p style="text-align:center; color:var(--mut); padding:20px; font-size:13px;">Chargement des médias...</p>`;
  const pair = new Array(user.pseudo, viewedProfilePseudo).sort().join("_");
  const channels = new Array("dm_" + pair, "general", "cours", "clubs");
  let medias = new Array();

  if (navigator.onLine && !DB_URL.includes("VOTRE_URL")) {
    const clean = DB_URL.replace(/\/$/, "");
    for (const ch of channels) {
      try {
        const r = await fetch(`${clean}/channels/${ch}.json`);
        const d = await r.json();
        if (d) Object.values(d).forEach(m => { if ((m.author === viewedProfilePseudo || ch.startsWith("dm_")) && (m.image || m.audio)) medias.push(m); });
      } catch (e) {}
    }
  } else {
    channels.forEach(ch => {
      const raw = localStorage.getItem("esgis_cache_" + ch);
      if (raw) JSON.parse(raw).forEach(([, m]) => { if ((m.author === viewedProfilePseudo || ch.startsWith("dm_")) && (m.image || m.audio)) medias.push(m); });
    });
  }

  if (!medias.length) {
    content.innerHTML = `<p style="text-align:center; color:var(--mut); padding:24px; font-size:13px;">Aucun média partagé avec ${viewedProfilePseudo}.</p>`;
    return;
  }

  content.innerHTML = "";
  const grid = document.createElement("div"); grid.className = "media-grid";
  medias.forEach(m => {
    if (m.image) {
      const img = document.createElement("img"); img.src = m.image;
      img.onclick = () => window.open(m.image); grid.appendChild(img);
    }
  });
  content.appendChild(grid);
  medias.forEach(m => {
    if (m.audio) {
      const div = document.createElement("div"); div.style.cssText = "padding:8px 14px; border-bottom:1px solid var(--brd);";
      div.innerHTML = `<small style="color:var(--mut);">🎤 Vocal (${m.time})</small><br>`;
      const aud = document.createElement("audio"); aud.controls = true; aud.src = m.audio;
      div.appendChild(aud); content.appendChild(div);
    }
  });
}

async function startCall(withVideo) {
  if (!currentDMPartner || !user) return alert("Ouvre d'abord un Inbox privé !");
  const clean = DB_URL.replace(/\/$/, "");
  activeCallId = new Array(user.pseudo, currentDMPartner).sort().join("_");
  saveCallLog(currentDMPartner, withVideo ? "📹 Appel vidéo sortant" : "📞 Appel audio sortant");

  document.getElementById("call-screen").style.display = "flex";
  document.getElementById("call-partner").textContent = currentDMPartner;
  document.getElementById("call-status").textContent = withVideo ? "📹 Appel vidéo..." : "📞 Appel audio...";
  document.getElementById("answer-btn").style.display = "none";

  try {
    localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: withVideo });
    document.getElementById("local-video").srcObject = localStream;
    document.getElementById("local-video").style.display = withVideo ? "block" : "none";
    pc = new RTCPeerConnection(rtcConfig);
    localStream.getTracks().forEach(t => pc.addTrack(t, localStream));
    pc.ontrack = e => { document.getElementById("remote-video").srcObject = e.streams[0]; };

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await new Promise(r => setTimeout(r, 1500));
    await fetch(`${clean}/calls/${activeCallId}.json`, {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ from: user.pseudo, to: currentDMPartner, video: withVideo, offer: pc.localDescription })
    });

    const waitAns = setInterval(async () => {
      if (!pc) return clearInterval(waitAns);
      const res = await fetch(`${clean}/calls/${activeCallId}.json`);
      const data = await res.json();
      if (!data) { clearInterval(waitAns); endCall(false); return; }
      if (data.answer && !pc.currentRemoteDescription) {
        await pc.setRemoteDescription(new RTCSessionDescription(data.answer));
        document.getElementById("call-status").textContent = "🟢 Connecté en direct";
        clearInterval(waitAns);
      }
    }, 2000);
  } catch (e) { alert("Erreur caméra/micro : " + e.message); endCall(); }
}

async function checkIncomingCalls() {
  if (!user || pc || !navigator.onLine || DB_URL.includes("VOTRE_URL")) return;
  const clean = DB_URL.replace(/\/$/, "");
  const res = await fetch(`${clean}/calls.json`);
  const calls = await res.json();
  if (!calls) return;
  for (const [id, c] of Object.entries(calls)) {
    if (c.to === user.pseudo && c.offer && !c.answer) {
      activeCallId = id; incomingCallData = c; playPing();
      document.getElementById("call-screen").style.display = "flex";
      document.getElementById("call-partner").textContent = c.from;
      document.getElementById("call-status").textContent = c.video ? "📹 Appel vidéo entrant..." : "📞 Appel audio entrant...";
      document.getElementById("answer-btn").style.display = "inline-block";
      break;
    }
  }
}

async function answerCall() {
  if (!incomingCallData || !activeCallId) return;
  const clean = DB_URL.replace(/\/$/, "");
  saveCallLog(incomingCallData.from, incomingCallData.video ? "📹 Appel vidéo entrant" : "📞 Appel audio entrant");
  document.getElementById("answer-btn").style.display = "none";
  document.getElementById("call-status").textContent = "🟢 Connexion en cours...";

  try {
    localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: incomingCallData.video });
    document.getElementById("local-video").srcObject = localStream;
    document.getElementById("local-video").style.display = incomingCallData.video ? "block" : "none";
    pc = new RTCPeerConnection(rtcConfig);
    localStream.getTracks().forEach(t => pc.addTrack(t, localStream));
    pc.ontrack = e => { document.getElementById("remote-video").srcObject = e.streams[0]; };

    await pc.setRemoteDescription(new RTCSessionDescription(incomingCallData.offer));
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    await new Promise(r => setTimeout(r, 1500));
    await fetch(`${clean}/calls/${activeCallId}.json`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ answer: pc.localDescription })
    });
    document.getElementById("call-status").textContent = "🟢 Connecté en direct";
  } catch (e) { alert("Erreur micro/caméra : " + e.message); endCall(); }
}

async function endCall(deleteDb = true) {
  if (localStream) { localStream.getTracks().forEach(t => t.stop()); localStream = null; }
  if (pc) { pc.close(); pc = null; }
  document.getElementById("call-screen").style.display = "none";
  if (deleteDb && activeCallId && navigator.onLine && !DB_URL.includes("VOTRE_URL")) {
    const clean = DB_URL.replace(/\/$/, "");
    await fetch(`${clean}/calls/${activeCallId}.json`, { method: "DELETE" });
  }
  activeCallId = null; incomingCallData = null;
}

function openBgModal() {
  document.getElementById("bg-modal").style.display = "flex";
  const savedDim = localStorage.getItem("esgis_bg_dim") || "65";
  document.getElementById("bg-dim-slider").value = savedDim;
  document.getElementById("dim-val").textContent = savedDim;
}

function applyTheme() {
  const box = document.getElementById("messages");
  if (!box) return;
}
  const customBg = localStorage.getItem("esgis_custom_bg");
  const dim = (parseInt(localStorage.getItem("esgis_bg_dim") || "65", 10) / 100).toFixed(2);
  themes.forEach(t => box.classList.remove(t));
  if (customBg) {
    box.style.backgroundImage = `linear-gradient(rgba(11, 17, 32, ${dim}), rgba(11, 17, 32, ${dim})), url(${customBg})`;
    box.style.backgroundSize = "cover"; box.style.backgroundPosition = "center";
  } else {
    box.style.backgroundImage = ""; box.style.backgroundSize = ""; box.style.backgroundPosition = "";
    box.classList.add(themes[themeIdx % themes.length]);
  }
}

function setGalleryBg(inp) {
  if (!inp.files || !inp.files[0]) return;
  compressImage(inp.files[0], 1080, data => {
    try {
      localStorage.setItem("esgis_custom_bg", data); applyTheme(); inp.value = "";
      document.getElementById("bg-modal").style.display = "none";
    } catch (e) { alert("Photo trop volumineuse."); }
  });
}

function updateBgDim(val) {
  document.getElementById("dim-val").textContent = val;
  localStorage.setItem("esgis_bg_dim", val);
  applyTheme();
}

function selectPresetTheme(idx) {
  localStorage.removeItem("esgis_custom_bg"); themeIdx = idx;
  localStorage.setItem("esgis_theme", themeIdx); applyTheme();
  document.getElementById("bg-modal").style.display = "none";
}

function resetChatBg() {
  localStorage.removeItem("esgis_custom_bg"); localStorage.setItem("esgis_bg_dim", "65");
  themeIdx = 0; localStorage.setItem("esgis_theme", "0"); applyTheme();
  document.getElementById("bg-modal").style.display = "none";
}

function toggleFullscreen() {
  const btn = document.getElementById("fs-btn");
  const doc = document.documentElement;
  const isFs = document.fullscreenElement || document.webkitFullscreenElement;
  if (!isFs) {
    if (doc.requestFullscreen) doc.requestFullscreen().catch(() => {});
    else if (doc.webkitRequestFullscreen) doc.webkitRequestFullscreen();
    btn.textContent = "🗗";
  } else {
    if (document.exitFullscreen) document.exitFullscreen().catch(() => {});
    else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
    btn.textContent = "⛶";
  }
}

window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); deferredPrompt = e; });
async function installApp() {
  if (deferredPrompt) { deferredPrompt.prompt(); deferredPrompt = null; }
  else alert("📲 iPhone : Partager > Sur l'écran d'accueil\n📲 Android : Menu ⋮ > Installer l'application");
}
const joinBtn = document.getElementById("join-btn");
if (joinBtn) {
  joinBtn.addEventListener("click", () => {
    const p = document.getElementById("pseudo").value.trim().replace(/[.#$\[\]]/g, "");
    const email = document.getElementById("email").value.trim().toLowerCase();
    const phone = document.getElementById("phone").value.trim().replace(/\s+/g, "");
    if (!p || (!email && !phone)) return alert("Entre ton pseudo ainsi que ton Gmail ou ton numéro !");
    user = {
      pseudo: p,
      email: email,
      phone: phone,
      filiere: document.getElementById("filiere").value,
      campus: document.getElementById("campus").value,
      avatar: tempAvatar || ""
    };
    localStorage.setItem("esgis_user", JSON.stringify(user));
    document.getElementById("login-screen").style.display = "none";
    init();
    registerDirectory();
  });
}
init();
