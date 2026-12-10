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
let mouthOpenAmount = 0;
let audioCtx = null;
let analyserNode = null;
let micSourceNode = null;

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

// Helper: Read live microphone speech volume to move lips & jaw while talking
async function startAudioMouthSync(mediaStreamTrack) {
  try {
    if (!mediaStreamTrack) return;
    if (audioCtx) {
      await audioCtx.close().catch(() => {});
    }
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") {
      await audioCtx.resume();
    }
    const stream = new MediaStream([mediaStreamTrack]);
    micSourceNode = audioCtx.createMediaStreamSource(stream);
    analyserNode = audioCtx.createAnalyser();
    analyserNode.fftSize = 256;
    micSourceNode.connect(analyserNode);

    const dataArray = new Uint8Array(analyserNode.frequencyBinCount);
    function sampleVoice() {
      if (!analyserNode) return;
      analyserNode.getByteFrequencyData(dataArray);
      let sum = 0;
      for (let i = 2; i < 28; i++) sum += dataArray[i];
      const avg = sum / 26;
      const target = Math.min(1, Math.max(0, (avg - 16) / 60));
      mouthOpenAmount += (target - mouthOpenAmount) * 0.38;
      requestAnimationFrame(sampleVoice);
    }
    sampleVoice();
  } catch {
    mouthOpenAmount = 0;
  }
}

// Helper: Auto-position full-body/face picture & animate head, eyes, lips, and body motion on phone
function createMobilePhotoStream() {
  const vidEl = document.getElementById("localVideo");
  vidEl.style.objectFit = "cover";
  vidEl.style.objectPosition = "center 18%";

  const canvas = document.createElement("canvas");
  canvas.width = 540;
  canvas.height = 960;
  const ctx = canvas.getContext("2d");

  if (avatarAnimId) cancelAnimationFrame(avatarAnimId);
  let tick = 0;
  let blinkTimer = 0;
  let blinkProgress = 0;

  function renderFrame() {
    tick += 0.035;
    blinkTimer += 1;

    // Natural eye blink every ~3.5 seconds
    if (blinkTimer > 85 && blinkProgress === 0) {
      blinkProgress = 1;
      blinkTimer = 0;
    }
    if (blinkProgress > 0) {
      blinkProgress += 1;
      if (blinkProgress > 7) blinkProgress = 0;
    }

    ctx.fillStyle = "#030712";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    if (uploadedRefImage) {
      // Natural head, body breathing, and speech-reactive nod
      const breathScale = 1.05 + Math.sin(tick * 0.9) * 0.013 + mouthOpenAmount * 0.006;
      const bodySwayX = Math.sin(tick * 0.65) * 7;
      const headNodY = Math.cos(tick * 0.9) * 5 - mouthOpenAmount * 4;
      const headTilt = Math.sin(tick * 0.5) * 0.02 + Math.sin(tick * 1.4) * (mouthOpenAmount * 0.012);

      const imgRatio = uploadedRefImage.width / uploadedRefImage.height;
      const boxRatio = canvas.width / canvas.height;
      let drawW, drawH;

      if (imgRatio > boxRatio) {
        drawH = canvas.height * breathScale;
        drawW = drawH * imgRatio;
      } else {
        drawW = canvas.width * breathScale;
        drawH = drawW / imgRatio;
      }

      // Auto-center horizontally and anchor top-center (14% offset) so head & full body frame properly
      const drawX = (canvas.width - drawW) / 2 + bodySwayX;
      const drawY = Math.min(0, (canvas.height - drawH) * 0.14) + headNodY;

      ctx.save();
      ctx.translate(canvas.width / 2, canvas.height * 0.28);
      ctx.rotate(headTilt);
      ctx.translate(-canvas.width / 2, -canvas.height * 0.28);
      ctx.drawImage(uploadedRefImage, drawX, drawY, drawW, drawH);

      // Voice-synced lower lip & jaw movement while speaking
      if (mouthOpenAmount > 0.04) {
        const jawShift = mouthOpenAmount * 5.5;
        const mouthZoneY = canvas.height * 0.25;
        const mouthZoneH = canvas.height * 0.13;
        ctx.drawImage(
          canvas,
          canvas.width * 0.33,
          mouthZoneY,
          canvas.width * 0.34,
          mouthZoneH,
          canvas.width * 0.33,
          mouthZoneY + jawShift,
          canvas.width * 0.34,
          mouthZoneH
        );
      }

      // Subtle eyelid blink pass
      if (blinkProgress > 0) {
        const lidAlpha = Math.sin((blinkProgress / 7) * Math.PI) * 0.28;
        ctx.fillStyle = `rgba(18, 12, 10, ${lidAlpha})`;
        ctx.fillRect(canvas.width * 0.32, canvas.height * 0.19, canvas.width * 0.36, 14);
      }

      ctx.restore();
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
        const targetVid = document.getElementById(isGuest ? "guestRemoteVideo" : "remoteVideo");
        track.attach(targetVid);
        targetVid.style.objectFit = "cover";
        targetVid.style.objectPosition = "center 18%";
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

    if (usePhotoMode) {
      await startAudioMouthSync(localAudTrack.mediaStreamTrack);
    }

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
  if (audioCtx) { await audioCtx.close().catch(() => {}); audioCtx = null; analyserNode = null; }
  mouthOpenAmount = 0;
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
    createMobilePhotoStream();
    document.getElementById("studioStatus").textContent = "Reference photo active — Ready for phone video call";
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