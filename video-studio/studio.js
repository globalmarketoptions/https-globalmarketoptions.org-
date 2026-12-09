let adminPassword = sessionStorage.getItem("vs_admin_pw") || "";
let lkRoom = null;
let localVidTrack = null;
let localAudTrack = null;
let isMirrored = false;
let micMuted = false;
let camHidden = false;
let mediaRecorder = null;
let recordedChunks = [];
let pollTimer = null;
let uploadedImage = null;
let avatarAnimId = null;

const params = new URLSearchParams(window.location.search);
const roomParam = params.get("c") || params.get("room");
const isHostMode = params.get("host") === "1" || params.get("admin") === "1";

function showView(id) {
  ["guestScreen", "lockScreen", "hostScreen"].forEach((s) => {
    document.getElementById(s).classList.toggle("hidden", s !== id);
  });
}

// 1. Route: Host Mode (?host=1) vs Normal Caller View
if (isHostMode || (adminPassword && !roomParam)) {
  if (adminPassword) {
    showView("hostScreen");
    loadDevices();
    startCallListener(true);
  } else {
    showView("lockScreen");
  }
} else {
  showView("guestScreen");
  startCallListener(false);
}

// 2. Host Password Unlock (1996)
document.getElementById("unlockForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const pw = document.getElementById("studioPassword").value.trim();
  const errEl = document.getElementById("lockError");
  errEl.textContent = "";

  try {
    const res = await fetch("/api/video-studio-auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "unlock", password: pw }),
    });
    const data = await res.json();
    if (!res.ok || !data.authorized) {
      errEl.textContent = data.error || "Wrong password.";
      return;
    }
    adminPassword = pw;
    sessionStorage.setItem("vs_admin_pw", pw);
    showView("hostScreen");
    await loadDevices();
    startCallListener(true);
  } catch {
    errEl.textContent = "Connection error.";
  }
});

// 3. Two-Way Automatic Ring Listener (Accept / Decline without extra clicks)
function startCallListener(asHost) {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(async () => {
    if (lkRoom) return;
    try {
      const res = await fetch("/api/video-studio-auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "check-ring" }),
      });
      const data = await res.json();

      if (asHost) {
        const alertBox = document.getElementById("incomingAlert");
        if (data.ringing && data.direction === "client-calling") {
          document.getElementById("roomInput").value = data.room || "private-line-1";
          alertBox.classList.remove("hidden");
        } else {
          alertBox.classList.add("hidden");
        }
      } else {
        if (data.ringing && data.direction === "admin-calling") {
          document.getElementById("guestTitle").textContent = "Incoming Video Call...";
          document.getElementById("guestStatus").textContent = "Tap Accept to answer";
        }
      }
    } catch {}
  }, 3000);
}

// Host Accept / Decline buttons
document.getElementById("acceptCallBtn").addEventListener("click", async () => {
  document.getElementById("incomingAlert").classList.add("hidden");
  await fetch("/api/video-studio-auth", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "clear-ring" }),
  });
  await startCall(true);
});

document.getElementById("declineCallBtn").addEventListener("click", async () => {
  document.getElementById("incomingAlert").classList.add("hidden");
  await fetch("/api/video-studio-auth", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "clear-ring" }),
  });
});

// Guest Accept / Decline buttons
document.getElementById("guestJoinBtn").addEventListener("click", async () => {
  await startCall(false);
});

document.getElementById("guestLeaveBtn").addEventListener("click", async () => {
  await fetch("/api/video-studio-auth", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "clear-ring" }),
  });
  await endCall(false);
  document.getElementById("guestStatus").textContent = "Call declined / ended";
});

// 4. Load Phone / Laptop Camera & Normal Microphone
async function loadDevices() {
  const statusEl = document.getElementById("hostStatus");
  try {
    const temp = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
    temp.getTracks().forEach((t) => t.stop());

    const devices = await navigator.mediaDevices.enumerateDevices();
    const camSel = document.getElementById("cameraSelect");
    const micSel = document.getElementById("micSelect");
    camSel.innerHTML = "";
    micSel.innerHTML = "";

    devices.filter((d) => d.kind === "videoinput").forEach((c, i) => {
      const opt = document.createElement("option");
      opt.value = c.deviceId;
      opt.textContent = c.label || `Camera ${i + 1}`;
      if (opt.textContent.toLowerCase().includes("obs")) opt.selected = true;
      camSel.appendChild(opt);
    });

    devices.filter((d) => d.kind === "audioinput").forEach((m, i) => {
      const opt = document.createElement("option");
      opt.value = m.deviceId;
      opt.textContent = m.label || `Microphone ${i + 1}`;
      micSel.appendChild(opt);
    });

    statusEl.textContent = "Mic & Camera ready";
  } catch {
    statusEl.textContent = "Allow Camera & Mic permission in browser";
  }
}

document.getElementById("refreshDevicesBtn").addEventListener("click", loadDevices);

// 5. Upload Picture & Build Live Animated Video Stream (Works on Phone WITHOUT OBS)
document.getElementById("personaPhoto").addEventListener("change", (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const img = new Image();
  img.onload = () => {
    uploadedImage = img;
    document.getElementById("videoSourceMode").value = "photo-avatar";
    document.getElementById("hostStatus").textContent = "Picture loaded — Ready to broadcast";
  };
  img.src = URL.createObjectURL(file);
});

function createPhotoAvatarVideoTrack() {
  const canvas = document.getElementById("avatarCanvas");
  const vidEl = document.getElementById("localVideo");
  canvas.width = 540;
  canvas.height = 960;
  vidEl.classList.add("hidden");
  canvas.classList.remove("hidden");
  document.getElementById("feedModeTag").textContent = "Photo Avatar Live";

  const ctx = canvas.getContext("2d");
  let t = 0;

  function renderFrame() {
    t += 0.03;
    ctx.fillStyle = "#090b0e";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    if (uploadedImage) {
      // Subtle realistic breathing & natural camera micro-movement
      const scale = 1.03 + Math.sin(t) * 0.012;
      const offsetY = Math.cos(t * 0.8) * 4;
      const imgRatio = uploadedImage.width / uploadedImage.height;
      const canvasRatio = canvas.width / canvas.height;
      let drawW, drawH;

      if (imgRatio > canvasRatio) {
        drawH = canvas.height * scale;
        drawW = drawH * imgRatio;
      } else {
        drawW = canvas.width * scale;
        drawH = drawW / imgRatio;
      }
      const x = (canvas.width - drawW) / 2;
      const y = (canvas.height - drawH) / 2 + offsetY;
      ctx.drawImage(uploadedImage, x, y, drawW, drawH);
    } else {
      ctx.fillStyle = "#a1a1aa";
      ctx.font = "20px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("Select a picture in Step 1 first", canvas.width / 2, canvas.height / 2);
    }
    avatarAnimId = requestAnimationFrame(renderFrame);
  }
  renderFrame();

  const stream = canvas.captureStream(24);
  return stream.getVideoTracks()[0];
}

// 6. Start Video Call (Host or Guest)
async function startCall(asHost) {
  const statusEl = document.getElementById(asHost ? "hostStatus" : "guestStatus");
  const roomName = asHost
    ? (document.getElementById("roomInput").value.trim() || "private-line-1")
    : (roomParam || "private-line-1");

  try {
    statusEl.textContent = asHost ? "Ringing & connecting..." : "Connecting call...";

    // Notify the other side automatically
    await fetch("/api/video-studio-auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "ring",
        direction: asHost ? "admin-calling" : "client-calling",
        room: roomName,
      }),
    });

    const res = await fetch("/api/video-studio-auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "token",
        password: asHost ? adminPassword : "",
        room: roomName,
      }),
    });
    const data = await res.json();
    if (!res.ok || !data.token || !data.url) {
      statusEl.textContent = data.error || "Call setup failed.";
      return;
    }

    const { Room, RoomEvent, LocalVideoTrack, createLocalVideoTrack, createLocalAudioTrack } = window.LivekitClient;
    lkRoom = new Room({ adaptiveStream: true, dynacast: true });

    lkRoom.on(RoomEvent.TrackSubscribed, (track) => {
      if (track.kind === "video") {
        track.attach(document.getElementById(asHost ? "remoteVideo" : "guestRemoteVideo"));
      }
      if (track.kind === "audio") {
        document.body.appendChild(track.attach());
      }
    });

    lkRoom.on(RoomEvent.ParticipantConnected, () => {
      statusEl.textContent = "Connected Live";
    });

    lkRoom.on(RoomEvent.ParticipantDisconnected, () => {
      statusEl.textContent = "Caller disconnected";
    });

    await lkRoom.connect(data.url, data.token);

    // Choose Photo Avatar Mode OR Live Camera Mode
    const mode = asHost ? document.getElementById("videoSourceMode").value : "camera";
    if (asHost && mode === "photo-avatar") {
      if (!uploadedImage) {
        statusEl.textContent = "Please choose a picture first!";
        await lkRoom.disconnect();
        lkRoom = null;
        return;
      }
      const rawTrack = createPhotoAvatarVideoTrack();
      localVidTrack = new LocalVideoTrack(rawTrack);
    } else {
      document.getElementById("avatarCanvas").classList.add("hidden");
      document.getElementById("localVideo").classList.remove("hidden");
      document.getElementById("feedModeTag").textContent = "Live Camera";

      const camId = asHost ? document.getElementById("cameraSelect").value : undefined;
      localVidTrack = await createLocalVideoTrack({
        deviceId: camId || undefined,
        resolution: { width: 720, height: 540, frameRate: 24 },
      });
      localVidTrack.attach(document.getElementById(asHost ? "localVideo" : "guestLocalVideo"));
    }

    // Always use normal phone/laptop mic (or selected mic)
    const micId = asHost ? document.getElementById("micSelect").value : undefined;
    localAudTrack = await createLocalAudioTrack({
      deviceId: micId || undefined,
      echoCancellation: true,
      noiseSuppression: true,
    });

    await lkRoom.localParticipant.publishTrack(localVidTrack, {
      videoEncoding: { maxBitrate: 900_000, maxFramerate: 24 },
    });
    await lkRoom.localParticipant.publishTrack(localAudTrack);

    statusEl.textContent = "Live on call";
    if (asHost) {
      document.getElementById("startCallBtn").disabled = true;
      document.getElementById("stopCallBtn").disabled = false;
      document.getElementById("muteMicBtn").disabled = false;
      document.getElementById("muteCamBtn").disabled = false;
    } else {
      document.getElementById("guestJoinBtn").classList.add("hidden");
      document.getElementById("guestMuteBtn").classList.remove("hidden");
    }
  } catch (err) {
    statusEl.textContent = err.message || "Could not connect call.";
  }
}

async function endCall(asHost) {
  if (avatarAnimId) { cancelAnimationFrame(avatarAnimId); avatarAnimId = null; }
  if (localVidTrack) { localVidTrack.stop(); localVidTrack = null; }
  if (localAudTrack) { localAudTrack.stop(); localAudTrack = null; }
  if (lkRoom) { await lkRoom.disconnect(); lkRoom = null; }

  if (asHost) {
    document.getElementById("hostStatus").textContent = "Call ended";
    document.getElementById("startCallBtn").disabled = false;
    document.getElementById("stopCallBtn").disabled = true;
    document.getElementById("muteMicBtn").disabled = true;
    document.getElementById("muteCamBtn").disabled = true;
  } else {
    document.getElementById("guestJoinBtn").classList.remove("hidden");
    document.getElementById("guestMuteBtn").classList.add("hidden");
  }
}

// 7. Controls
document.getElementById("startCallBtn").addEventListener("click", () => startCall(true));
document.getElementById("stopCallBtn").addEventListener("click", () => endCall(true));

document.getElementById("copyLinkBtn").addEventListener("click", () => {
  const roomName = document.getElementById("roomInput").value.trim() || "private-line-1";
  const url = `${window.location.origin}/video-studio/?c=${encodeURIComponent(roomName)}`;
  navigator.clipboard.writeText(url);
  const btn = document.getElementById("copyLinkBtn");
  btn.textContent = "Link Copied!";
  setTimeout(() => (btn.textContent = "Copy Call Link"), 2500);
});

document.getElementById("muteMicBtn").addEventListener("click", async (e) => {
  if (!localAudTrack) return;
  micMuted = !micMuted;
  micMuted ? await localAudTrack.mute() : await localAudTrack.unmute();
  e.target.textContent = micMuted ? "Unmute Mic" : "Mute Mic";
});

document.getElementById("guestMuteBtn").addEventListener("click", async (e) => {
  if (!localAudTrack) return;
  micMuted = !micMuted;
  micMuted ? await localAudTrack.mute() : await localAudTrack.unmute();
  e.target.textContent = micMuted ? "Unmute" : "Mute";
});

document.getElementById("muteCamBtn").addEventListener("click", async (e) => {
  if (!localVidTrack) return;
  camHidden = !camHidden;
  camHidden ? await localVidTrack.mute() : await localVidTrack.unmute();
  e.target.textContent = camHidden ? "Show Video" : "Hide Video";
});

document.getElementById("flipCamBtn").addEventListener("click", () => {
  isMirrored = !isMirrored;
  const val = isMirrored ? "scaleX(-1)" : "scaleX(1)";
  ["localVideo", "avatarCanvas"].forEach((id) => {
    const el = document.getElementById(id);
    el.style.transform = val;
    el.style.webkitTransform = val;
  });
});

document.getElementById("filterSelect").addEventListener("change", (e) => {
  ["localVideo", "avatarCanvas"].forEach((id) => {
    const el = document.getElementById(id);
    el.style.filter = e.target.value;
    el.style.webkitFilter = e.target.value;
  });
});

document.getElementById("fullscreenBtn").addEventListener("click", () => {
  const rv = document.getElementById("remoteVideo");
  if (rv.requestFullscreen) rv.requestFullscreen();
  else if (rv.webkitEnterFullscreen) rv.webkitEnterFullscreen();
});

document.getElementById("lockBtn").addEventListener("click", () => {
  sessionStorage.removeItem("vs_admin_pw");
  window.location.href = `${window.location.origin}/video-studio/?host=1`;
});

document.getElementById("recordBtn").addEventListener("click", (e) => {
  const canvasEl = document.getElementById("avatarCanvas");
  const vidEl = document.getElementById("localVideo");
  const stream = !canvasEl.classList.contains("hidden") ? canvasEl.captureStream(24) : vidEl.srcObject;
  if (!stream) {
    alert("Tap 'Call / Go Live' first.");
    return;
  }
  if (!mediaRecorder || mediaRecorder.state === "inactive") {
    recordedChunks = [];
    mediaRecorder = new MediaRecorder(stream);
    mediaRecorder.ondataavailable = (ev) => { if (ev.data.size > 0) recordedChunks.push(ev.data); };
    mediaRecorder.onstop = () => {
      const blob = new Blob(recordedChunks, { type: "video/webm" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `call-clip-${Date.now()}.webm`;
      a.click();
    };
    mediaRecorder.start();
    e.target.textContent = "Stop & Save";
    e.target.classList.replace("bg-amber", "bg-red");
  } else {
    mediaRecorder.stop();
    e.target.textContent = "Record";
    e.target.classList.replace("bg-red", "bg-amber");
  }
});