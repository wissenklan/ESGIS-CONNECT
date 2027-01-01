if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js"));
}

const DB_URL = "https://esgis-connect-default-rtdb.europe-west1.firebasedatabase.app";

let user = JSON.parse(localStorage.getItem("esgis_user") || "null");
let tempAvatar = "", currentChannel = "general", lastHash = "", lastMsgCount = 0;
let mediaRecorder = null, audioChunks = new Array(), isRecording = false, deferredPrompt = null;
let currentDMPartner = "", viewedProfilePseudo = "", activeStoryId = "", activeStoryData = null;
let pc = null, localStream = null, activeCallId = null, incomingCallData = null;
const rtcConfig = {
  iceServers: new Array(
    { urls: "stun:" + "stun.l.google." + "com:19302" },
    { urls: "stun:" + "stun1.l.google." + "com:19302" }
  )
};

function attachRemoteStream(stream) {
  const rv = document.getElementById("remote-video");
  const ra = document.getElementById("remote-audio");
  if (rv) {
    rv.srcObject = stream;
    rv.muted = false;
    rv.volume = 1.0;
    rv.play().catch(() => {});
  }
  if (ra) {
    ra.srcObject = stream;
    ra.muted = false;
    ra.volume = 1.0;
    ra.play().catch(() => {});
  }
}

async function startCall(withVideo) {
  if (!currentDMPartner || !user) return alert("Ouvre d'abord un Inbox privé !");
  activeCallId = new Array(user.pseudo, currentDMPartner).sort().join("_");
  saveCallLog(currentDMPartner, withVideo ? "📹 Appel vidéo sortant" : "📞 Appel audio sortant");

  document.getElementById("call-screen").style.display = "flex";
  document.getElementById("call-partner").textContent = currentDMPartner;
  document.getElementById("call-status").textContent = withVideo ? "📹 Appel vidéo..." : "📞 Appel audio...";
  document.getElementById("answer-btn").style.display = "none";

  try {
    await fetch(`${DB_URL}/calls/${activeCallId}.json`, { method: "DELETE" });
    localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: withVideo });
    const lv = document.getElementById("local-video");
    lv.srcObject = localStream;
    lv.muted = true;
    lv.style.display = withVideo ? "block" : "none";

    pc = new RTCPeerConnection(rtcConfig);
    localStream.getTracks().forEach(t => pc.addTrack(t, localStream));
    pc.ontrack = e => attachRemoteStream(e.streams.item(0));

    pc.onicecandidate = e => {
      if (e.candidate && activeCallId) {
        fetch(`${DB_URL}/calls/${activeCallId}/callerCandidates.json`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify(e.candidate.toJSON())
        });
      }
    };

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await fetch(`${DB_URL}/calls/${activeCallId}.json`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ from: user.pseudo, to: currentDMPartner, video: withVideo, offer: { type: offer.type, sdp: offer.sdp } })
    });

    const addedCandidates = new Set();
    const waitAns = setInterval(async () => {
      if (!pc) return clearInterval(waitAns);
      const res = await fetch(`${DB_URL}/calls/${activeCallId}.json`);
      const data = await res.json();
      if (!data) { clearInterval(waitAns); endCall(false); return; }
      if (data.answer && !pc.currentRemoteDescription) {
        await pc.setRemoteDescription(new RTCSessionDescription(data.answer));
        document.getElementById("call-status").textContent = "🟢 Connecté en direct";
      }
      if (data.calleeCandidates && pc.remoteDescription) {
        Object.entries(data.calleeCandidates).forEach(([k, cand]) => {
          if (!addedCandidates.has(k)) {
            addedCandidates.add(k);
            pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
          }
        });
      }
    }, 1000);
  } catch (e) { alert("Erreur caméra/micro : " + e.message); endCall(); }
}

async function answerCall() {
  if (!incomingCallData || !activeCallId) return;
  saveCallLog(incomingCallData.from, incomingCallData.video ? "📹 Appel vidéo entrant" : "📞 Appel audio entrant");
  document.getElementById("answer-btn").style.display = "none";
  document.getElementById("call-status").textContent = "🟢 Connexion en cours...";

  try {
    localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: incomingCallData.video });
    const lv = document.getElementById("local-video");
    lv.srcObject = localStream;
    lv.muted = true;
    lv.style.display = incomingCallData.video ? "block" : "none";

    pc = new RTCPeerConnection(rtcConfig);
    localStream.getTracks().forEach(t => pc.addTrack(t, localStream));
    pc.ontrack = e => attachRemoteStream(e.streams.item(0));

    pc.onicecandidate = e => {
      if (e.candidate && activeCallId) {
        fetch(`${DB_URL}/calls/${activeCallId}/calleeCandidates.json`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify(e.candidate.toJSON())
        });
      }
    };

    await pc.setRemoteDescription(new RTCSessionDescription(incomingCallData.offer));
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    await fetch(`${DB_URL}/calls/${activeCallId}.json`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ answer: { type: answer.type, sdp: answer.sdp } })
    });
    document.getElementById("call-status").textContent = "🟢 Connecté en direct";

    const addedCandidates = new Set();
    const waitCand = setInterval(async () => {
      if (!pc) return clearInterval(waitCand);
      const res = await fetch(`${DB_URL}/calls/${activeCallId}.json`);
      const data = await res.json();
      if (!data) { clearInterval(waitCand); endCall(false); return; }
      if (data.callerCandidates) {
        Object.entries(data.callerCandidates).forEach(([k, cand]) => {
          if (!addedCandidates.has(k)) {
            addedCandidates.add(k);
            pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
          }
        });
      }
    }, 1000);
  } catch (e) { alert("Erreur micro/caméra : " + e.message); endCall(); }
}
async function checkIncomingCalls() {
  if (!user || pc || !navigator.onLine) return;
  const res = await fetch(`${DB_URL}/calls.json`);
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
  saveCallLog(incomingCallData.from, incomingCallData.video ? "📹 Appel vidéo entrant" : "📞 Appel audio entrant");
  document.getElementById("answer-btn").style.display = "none";
  document.getElementById("call-status").textContent = "🟢 Connexion en cours...";

  try {
    localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: incomingCallData.video });
    const lv = document.getElementById("local-video");
    lv.srcObject = localStream;
    lv.muted = true;
    lv.style.display = incomingCallData.video ? "block" : "none";

    pc = new RTCPeerConnection(rtcConfig);
    localStream.getTracks().forEach(t => pc.addTrack(t, localStream));
    pc.ontrack = e => attachRemoteStream(e.streams.item(0));

    pc.onicecandidate = e => {
      if (e.candidate && activeCallId) {
        fetch(`${DB_URL}/calls/${activeCallId}/calleeCandidates.json`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify(e.candidate.toJSON())
        });
      }
    };

    await pc.setRemoteDescription(new RTCSessionDescription(incomingCallData.offer));
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    await fetch(`${DB_URL}/calls/${activeCallId}.json`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ answer: { type: answer.type, sdp: answer.sdp } })
    });
    document.getElementById("call-status").textContent = "🟢 Connecté en direct";

    const addedCandidates = new Set();
    const waitCand = setInterval(async () => {
      if (!pc) return clearInterval(waitCand);
      const res = await fetch(`${DB_URL}/calls/${activeCallId}.json`);
      const data = await res.json();
      if (!data) { clearInterval(waitCand); endCall(false); return; }
      if (data.callerCandidates) {
        Object.entries(data.callerCandidates).forEach(([k, cand]) => {
          if (!addedCandidates.has(k)) {
            addedCandidates.add(k);
            pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
          }
        });
      }
    }, 1000);
  } catch (e) { alert("Erreur micro/caméra : " + e.message); endCall(); }
}

async function endCall(deleteDb = true) {
  if (localStream) { localStream.getTracks().forEach(t => t.stop()); localStream = null; }
  if (pc) { pc.close(); pc = null; }
  document.getElementById("call-screen").style.display = "none";
  if (deleteDb && activeCallId && navigator.onLine) {
    await fetch(`${DB_URL}/calls/${activeCallId}.json`, { method: "DELETE" });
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
  const customBg = localStorage.getItem("esgis_custom_bg");
  const dim = (parseInt(localStorage.getItem("esgis_bg_dim") || "65", 10) / 100).toFixed(2);
  themes.forEach(t => box.classList.remove(t));
  if (customBg) {
    box.style.backgroundImage = `linear-gradient(rgba(11, 17, 32, ${dim}), rgba(11, 17, 32, ${dim})), url(${customBg})`;
    box.style.backgroundSize = "cover"; box.style.backgroundPosition = "center";
  } else {
    box.style.backgroundImage = ""; box.style.backgroundSize = ""; box.style.backgroundPosition = "";
    box.classList.add(themes.at(themeIdx % themes.length));
  }
}

function setGalleryBg(inp) {
  if (!inp.files || !inp.files.item(0)) return;
  compressImage(inp.files.item(0), 1080, data => {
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
  const btn = document.getElementById("fs-btn"), doc = document.documentElement;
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

init();

