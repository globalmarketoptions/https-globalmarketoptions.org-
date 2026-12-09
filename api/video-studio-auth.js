import crypto from "crypto";

function base64url(input) {
  return Buffer.from(input)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function createLiveKitToken({ apiKey, apiSecret, roomName, identity, isHost }) {
  const header = base64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const now = Math.floor(Date.now() / 1000);
  const payload = base64url(
    JSON.stringify({
      iss: apiKey,
      sub: identity,
      nbf: now - 10,
      exp: now + 60 * 60 * 6,
      video: {
        room: roomName,
        roomJoin: true,
        canPublish: true,
        canSubscribe: true,
        canPublishData: true,
        roomAdmin: Boolean(isHost),
      },
    })
  );

  const signature = base64url(
    crypto
      .createHmac("sha256", apiSecret)
      .update(`${header}.${payload}`)
      .digest()
  );

  return `${header}.${payload}.${signature}`;
}

export default function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const { action = "unlock", password, room = "vip-desk-1" } = req.body || {};
  const expectedPassword = (process.env.VIDEO_STUDIO_PASSWORD || "1996").trim();
  const submittedPassword = String(password || "").trim();

  // 1. Unlock Admin Dashboard
  if (action === "unlock") {
    if (!submittedPassword || submittedPassword !== expectedPassword) {
      return res.status(401).json({ error: "Invalid studio password" });
    }

    return res.status(200).json({
      ok: true,
      authorized: true,
      sessionToken: Buffer.from(`${Date.now()}:video-studio`).toString("base64"),
    });
  }

  // 2. Issue LiveKit Room Token (for Admin Host or ?room= Guest)
  if (action === "token") {
    const isHost = submittedPassword === expectedPassword;
    const apiKey = process.env.LIVEKIT_API_KEY;
    const apiSecret = process.env.LIVEKIT_API_SECRET;
    const url = process.env.LIVEKIT_URL;

    if (!apiKey || !apiSecret || !url) {
      return res.status(500).json({
        error: "LIVEKIT_API_KEY, LIVEKIT_API_SECRET, or LIVEKIT_URL missing in Vercel",
      });
    }

    const cleanRoom = String(room || "vip-desk-1").trim();
    const identity = isHost
      ? "studio-admin"
      : `guest-${Math.floor(1000 + Math.random() * 9000)}`;

    const token = createLiveKitToken({
      apiKey,
      apiSecret,
      roomName: cleanRoom,
      identity,
      isHost,
    });

    return res.status(200).json({
      ok: true,
      authorized: isHost,
      token,
      url,
      isHost,
    });
  }

  return res.status(400).json({ error: "Invalid action" });
}