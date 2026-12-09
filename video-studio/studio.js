let adminPassword = sessionStorage.getItem("vs_admin_pw") || "";
let lkRoom = null;
let localVidTrack = null;
let localAudTrack = null;
let isMirrored = false;
let micMuted = false;
let camHidden = false;
let mediaRecorder = null;
let recordedChunks = [];
let uploadedRefImage = null;
let avatarAnimId = null;

const params = new URLSearchParams(window.location.search);
const guestRoomParam = params.get("room");

// 1. Route Screen: Guest View (?room=...) vs Admin Lock vs Already Unlocked
if (guestRoomParam) {
  document.getElementById("lockScreen").classList.add("hidden");
  document.getElementById("studioScreen").classList.add("hidden");
  document.getElementById("guestScreen").classList.remove("hidden");
  document.getElementById("guestStatus").textContent = `Room: ${guestRoomParam}`;
} else if (adminPassword) {
  document.getElementById("lockScreen").classList.add("hidden");
  document.getElementById("studioScreen").classList.remove("hidden");
  loadDevices();
}

// 2. Unlock Admin Dashboard with Password (1996)
document.getElementById("unlockForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const pw = document.getElementById("studioPassword").value.trim();
  const errEl = document.getElementById("lockError");
  errEl.textContent = "";

  if (!pw) {
    errEl.textContent = "Please enter your admin password.";
    return;
  }

  try {
    const res = await fetch("/api/video-studio-auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "unlock", password: pw }),
    });
    const data = await res.json();
    if (!res.ok || !data.authorized) {
      errEl.textContent = data.error || "Incorrect admin password.";
      return;
    }

    adminPassword = pw;
    sessionStorage.setItem("vs_admin_pw", pw);
    document.getElementById("lockScreen").classList.add("hidden");
    document.getElementById("studioScreen").classList.remove("hidden");
    await loadDevices();
  } catch {
    errEl.textContent = "Network error checking password.";
  }
});

// 3. Auto-Detect Phone Cameras/Mics, OBS Virtual Camera & VB-CABLE
async function loadDevices() {
  const statusEl = document.getElementById("studioStatus");
  try {
    const tempStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
    tempStream.getTracks().forEach((t) => t.stop());

    const devices = await navigator.mediaDevices.enumerateDevices();
    const camSelect = document.getElementById("cameraSelect");
    const micSelect = document.getElementById("micSelect");
    camSelect.innerHTML = "";
    micSelect.innerHTML = "";

    const cams = devices.filter((d) => d.kind === "videoinput");
    const mics = devices.filter((d) => d.kind === "audioinput");

    cams.forEach((c, i) => {
      const opt = document.createElement("option");
      opt.value = c.deviceId;
      opt.textContent = c.label || `Camera ${i + 1}`;
      if (opt.textContent.toLowerCase().includes("obs")) opt.selected = true;
      camSelect.appendChild(opt);
    });

    mics.forEach((m, i) => {
      const opt = document.createElement("option");
      opt.value = m.deviceId;
      opt.textContent = m.label || `Microphone ${i + 1}`;
      if (opt.textContent.toLowerCase().includes("cable")) opt.selected = true;
      micSelect.appendChild(opt);
    });

    statusEl.textContent = uploadedRefImage
      ? "Photo Avatar & Mic ready — Click Start Broadcast"
      : "Devices ready — Select Photo or Camera & Click Start Broadcast";
  } catch {
    statusEl.textContent = uploadedRefImage
      ? "Photo Avatar ready — Allow Mic when starting call"
      : "Allow Camera & Microphone access in your browser.";
  }
}

document.getElementById("refreshDevicesBtn").addEventListener("click", loadDevices);

// Helper: Create live animated video stream from uploaded full-body/face picture on mobile
function createMobilePhotoStream() {
  const vidEl = document.getElementById("localVideo");
  const canvas = document.createElement("canvas");
  canvas.width = 540;
  canvas.height = 960;
  const ctx = canvas.getContext("2d");

  if (avatarAnimId) cancelAnimationFrame(avatarAnimId);
  let tick = 0;

  function renderFrame() {
    tick += 0.03;
    ctx.fillStyle = "#030712";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    if (uploadedRefImage) {
      const scale = 1.03 + Math.sin(tick) * 0.012;
      const offsetY = Math.cos(tick * 0.8) * 4;
      const imgRatio = uploadedRefImage.width / uploadedRefImage.height;
      const boxRatio = canvas.width / canvas.height;
      let drawW, drawH;

      if (imgRatio > boxRatio) {
        drawH = canvas.height * scale;
        drawW = drawH * imgRatio;
      } else {
        drawW = canvas.width * scale;
        drawH = drawW / imgRatio;
      }
      ctx.drawImage(
        uploadedRefImage,
        (canvas.width - drawW) / 2,
        (canvas.height - drawH) / 2 + offsetY,
        drawW,
        drawH
      );
    }
    avatarAnimId = requestAnimationFrame(renderFrame);
  }
  renderFrame();

  const stream = canvas.captureStream(24);
  vidEl.srcObject = stream;
  vidEl.play().catch(() => {});
  return stream.getVideoTracks()[0];
}

// 4. Connect to LiveKit Room (Low-Data 540p @ 24fps, 900kbps max)
async function connectCall(isGuest = false) {
  const statusEl = document.getElementById(isGuest ? "guestStatus" : "studioStatus");
  const roomName = isGuest
    ? guestRoomParam
    : document.getElementById("roomInput").value.trim() || "vip-desk-1";

  try {
    statusEl.textContent = "Connecting to call room...";
    const res = await fetch("/api/video-studio-auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "token",
        password: isGuest ? "" : adminPassword,
        room: roomName,
      }),
    });
    const data = await res.json();
    if (!res.ok || !data.token || !data.url) {
      statusEl.textContent = data.error || "Missing LiveKit token or URL.";
      return;
    }

    const { Room, RoomEvent, LocalVideoTrack, createLocalVideoTrack, createLocalAudioTrack } = window.LivekitClient;
    lkRoom = new Room({ adaptiveStream: true, dynacast: true });

    lkRoom.on(RoomEvent.TrackSubscribed, (track) => {
      if (track.kind === "video") {
        track.attach(document.getElementById(isGuest ? "guestRemoteVideo" : "remoteVideo"));
      }
      if (track.kind === "audio") {
        document.body.appendChild(track.attach());
      }
    });

    lkRoom.on(RoomEvent.ParticipantConnected, () => {
      statusEl.textContent = `Caller connected in ${roomName}`;
    });

    lkRoom.on(RoomEvent.ParticipantDisconnected, () => {
      statusEl.textContent = `LIVE in ${roomName} (Waiting for caller)`;
    });

    await lkRoom.connect(data.url, data.token);

    const camId = isGuest ? undefined : document.getElementById("cameraSelect").value;
    const micId = isGuest ? undefined : document.getElementById("micSelect").value;
    const modeEl = document.getElementById("videoSourceMode");
    const usePhotoMode = !isGuest && uploadedRefImage && (!modeEl || modeEl.value === "photo-avatar");

    if (usePhotoMode) {
      const rawTrack = createMobilePhotoStream();
      localVidTrack = new LocalVideoTrack(rawTrack);
    } else {
      localVidTrack = await createLocalVideoTrack({
        deviceId: camId || undefined,
        resolution: { width: 960, height: 540, frameRate: 24 },
      });
      localVidTrack.attach(document.getElementById(isGuest ? "guestLocalVideo" : "localVideo"));
    }

    localAudTrack = await createLocalAudioTrack({
      deviceId: micId || undefined,
      echoCancellation: true,
      noiseSuppression: true,
    });

    await lkRoom.localParticipant.publishTrack(localVidTrack, {
      videoEncoding: { maxBitrate: 900_000, maxFramerate: 24 },
    });
    await lkRoom.localParticipant.publishTrack(localAudTrack);

    statusEl.textContent = `LIVE in room: ${roomName}`;
    if (isGuest) {
      document.getElementById("guestJoinBtn").classList.add("hidden");
      document.getElementById("guestLeaveBtn").classList.remove("hidden");
    } else {
      document.getElementById("startCallBtn").disabled = true;
      document.getElementById("stopCallBtn").disabled = false;
      document.getElementById("muteMicBtn").disabled = false;
      document.getElementById("muteCamBtn").disabled = false;
    }
  } catch (err) {
    statusEl.textContent = err.message || "Call connection failed.";
  }
}

async function disconnectCall(isGuest = false) {
  if (avatarAnimId) { cancelAnimationFrame(avatarAnimId); avatarAnimId = null; }
  if (localVidTrack) { localVidTrack.stop(); localVidTrack = null; }
  if (localAudTrack) { localAudTrack.stop(); localAudTrack = null; }
  if (lkRoom) { await lkRoom.disconnect(); lkRoom = null; }

  if (isGuest) {
    document.getElementById("guestStatus").textContent = "Call ended";
    document.getElementById("guestJoinBtn").classList.remove("hidden");
    document.getElementById("guestLeaveBtn").classList.add("hidden");
  } else {
    document.getElementById("studioStatus").textContent = "Call ended";
    document.getElementById("startCallBtn").disabled = false;
    document.getElementById("stopCallBtn").disabled = true;
    document.getElementById("muteMicBtn").disabled = true;
    document.getElementById("muteCamBtn").disabled = true;
  }
}

// 5. Button & Control Handlers
document.getElementById("startCallBtn").addEventListener("click", () => connectCall(false));
document.getElementById("stopCallBtn").addEventListener("click", () => disconnectCall(false));
document.getElementById("guestJoinBtn").addEventListener("click", () => connectCall(true));
document.getElementById("guestLeaveBtn").addEventListener("click", () => disconnectCall(true));

document.getElementById("copyLinkBtn").addEventListener("click", () => {
  const roomName = document.getElementById("roomInput").value.trim() || "vip-desk-1";
  const url = `${window.location.origin}/video-studio/?room=${encodeURIComponent(roomName)}`;
  navigator.clipboard.writeText(url);
  const btn = document.getElementById("copyLinkBtn");
  btn.textContent = "Guest Link Copied!";
  setTimeout(() => (btn.textContent = "Copy Secure Guest Link"), 2500);
});

document.getElementById("muteMicBtn").addEventListener("click", async (e) => {
  if (!localAudTrack) return;
  micMuted = !micMuted;
  micMuted ? await localAudTrack.mute() : await localAudTrack.unmute();
  e.target.textContent = micMuted ? "Unmute Mic" : "Mute Mic";
});

document.getElementById("muteCamBtn").addEventListener("click", async (e) => {
  if (!localVidTrack) return;
  camHidden = !camHidden;
  camHidden ? await localVidTrack.mute() : await localVidTrack.unmute();
  e.target.textContent = camHidden ? "Show Cam" : "Hide Cam";
});

document.getElementById("flipCamBtn").addEventListener("click", () => {
  isMirrored = !isMirrored;
  const val = isMirrored ? "scaleX(-1)" : "scaleX(1)";
  const vid = document.getElementById("localVideo");
  vid.style.transform = val;
  vid.style.webkitTransform = val;
});

document.getElementById("filterSelect").addEventListener("change", (e) => {
  const vid = document.getElementById("localVideo");
  vid.style.filter = e.target.value;
  vid.style.webkitFilter = e.target.value;
});

document.getElementById("fullscreenBtn").addEventListener("click", () => {
  const rv = document.getElementById("remoteVideo");
  if (rv.requestFullscreen) rv.requestFullscreen();
  else if (rv.webkitEnterFullscreen) rv.webkitEnterFullscreen();
});

document.getElementById("popoutBtn").addEventListener("click", () => {
  window.open(window.location.href, "OBSStudioPopout", "width=540,height=960");
});

document.getElementById("lockBtn").addEventListener("click", () => {
  sessionStorage.removeItem("vs_admin_pw");
  window.location.reload();
});

document.getElementById("pitchSlider").addEventListener("input", (e) => {
  document.getElementById("pitchVal").textContent = (e.target.value > 0 ? "+" : "") + e.target.value;
});

document.getElementById("personaPhoto").addEventListener("change", (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const objectUrl = URL.createObjectURL(file);
  const img = document.getElementById("personaPreview");
  img.src = objectUrl;
  img.classList.remove("hidden");

  const loadedImg = new Image();
  loadedImg.onload = () => {
    uploadedRefImage = loadedImg;
    const modeEl = document.getElementById("videoSourceMode");
    if (modeEl) modeEl.value = "photo-avatar";
    document.getElementById("studioStatus").textContent = "Reference photo loaded — Ready for phone video call";
  };
  loadedImg.src = objectUrl;
});

// 6. Local Video Recorder
document.getElementById("recordBtn").addEventListener("click", (e) => {
  const vidEl = document.getElementById("localVideo");
  if (!vidEl.srcObject) {
    alert("Click 'Start Broadcast' first so your video feed is active.");
    return;
  }

  if (!mediaRecorder || mediaRecorder.state === "inactive") {
    recordedChunks = [];
    mediaRecorder = new MediaRecorder(vidEl.srcObject);
    mediaRecorder.ondataavailable = (ev) => {
      if (ev.data.size > 0) recordedChunks.push(ev.data);
    };
    mediaRecorder.onstop = () => {
      const blob = new Blob(recordedChunks, { type: "video/webm" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `video-clip-${Date.now()}.webm`;
      a.click();
    };
    mediaRecorder.start();
    e.target.textContent = "Stop & Save Video";
    e.target.classList.replace("btn-amber", "btn-red");
  } else {
    mediaRecorder.stop();
    e.target.textContent = "Record Call Clip";
    e.target.classList.replace("btn-red", "btn-amber");
  }
});