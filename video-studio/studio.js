const lockScreen = document.getElementById("lock-screen");
const studioApp = document.getElementById("studio-app");
const passwordInput = document.getElementById("studio-password");
const unlockBtn = document.getElementById("unlock-btn");
const authError = document.getElementById("auth-error");

const startCamBtn = document.getElementById("start-cam-btn");
const stopCamBtn = document.getElementById("stop-cam-btn");
const popoutBtn = document.getElementById("popout-btn");
const personaInput = document.getElementById("persona-photo");
const pitchInput = document.getElementById("voice-pitch");

const videoEl = document.getElementById("local-video");
const canvasEl = document.getElementById("studio-canvas");
const ctx = canvasEl.getContext("2d");

let mediaStream = null;
let rafId = null;
let personaImg = null;

unlockBtn.addEventListener("click", async () => {
  authError.textContent = "";
  const password = passwordInput.value.trim();
  if (!password) {
    authError.textContent = "Please enter your password.";
    return;
  }

  try {
    const res = await fetch("/api/video-studio-auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    });
    const data = await res.json();
    if (!res.ok || !data.authorized) {
      authError.textContent = data.error || "Access denied.";
      return;
    }
    lockScreen.classList.add("hidden");
    studioApp.classList.remove("hidden");
  } catch {
    authError.textContent = "Network error checking password.";
  }
});

personaInput.addEventListener("change", (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      personaImg = img;
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
});

function renderFrame() {
  if (!mediaStream) return;
  if (videoEl.videoWidth && videoEl.videoHeight) {
    canvasEl.width = videoEl.videoWidth;
    canvasEl.height = videoEl.videoHeight;
    ctx.drawImage(videoEl, 0, 0, canvasEl.width, canvasEl.height);

    if (personaImg) {
      const boxW = canvasEl.width * 0.28;
      const boxH = boxW * (personaImg.height / personaImg.width);
      ctx.drawImage(personaImg, 24, 24, boxW, boxH);
    }
  }
  rafId = requestAnimationFrame(renderFrame);
}

startCamBtn.addEventListener("click", async () => {
  if (mediaStream) return;
  mediaStream = await navigator.mediaDevices.getUserMedia({
    video: { width: 1280, height: 720 },
    audio: true,
  });
  videoEl.srcObject = mediaStream;
  await videoEl.play();
  renderFrame();
});

stopCamBtn.addEventListener("click", () => {
  if (rafId) cancelAnimationFrame(rafId);
  if (mediaStream) {
    mediaStream.getTracks().forEach((t) => t.stop());
    mediaStream = null;
  }
  ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);
});

popoutBtn.addEventListener("click", () => {
  const win = window.open("", "OBSStudioView", "width=1280,height=720");
  if (!win) return;
  win.document.write(`
    <html><body style="margin:0;background:#000;overflow:hidden;">
      <canvas id="obs-c" style="width:100vw;height:100vh;object-fit:cover;"></canvas>
      <script>
        const target = document.getElementById("obs-c");
        const tctx = target.getContext("2d");
        const src = window.opener.document.getElementById("studio-canvas");
        function loop() {
          if (src.width && src.height) {
            target.width = src.width;
            target.height = src.height;
            tctx.drawImage(src, 0, 0);
          }
          requestAnimationFrame(loop);
        }
        loop();
      <\/script>
    </body></html>
  `);
});