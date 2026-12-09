const crypto = require("crypto");

let callState = {
  direction: "none", // "admin-calling" or "client-calling"
  room: "private-line-1",
  callerName: "Caller",
  timestamp: 0,
};

function base64url(input) {
  return Buffer.from(input)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function createLiveKitToken(apiKey, apiSecret, roomName, participantIdentity, isAdmin) {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "HS256", typ: "JWT" };
  const payload = {
    iss: apiKey,
    sub: participantIdentity,
    iat: now,
    nbf: now,
    exp: now + 60 * 60 * 4,
    video: {
      room: roomName,
      roomJoin: true,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
      roomAdmin: Boolean(isAdmin),
    },
  };

  const encodedHeader = base64url(JSON.stringify(header));
  const encodedPayload = base64url(JSON.stringify(payload));
  const signature = crypto
    .createHmac("sha256", apiSecret)
    .update(`${encodedHeader}.${encodedPayload}`)
    .digest("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");

  return `${encodedHeader}.${encodedPayload}.${signature}`;
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  const { action, password, room, callerName, direction } = req.body || {};
  const expectedPassword = process.env.VIDEO_STUDIO_PASSWORD || "1996";
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  const livekitUrl = process.env.LIVEKIT_URL;

  if (action === "unlock") {
    if (!password || password !== expectedPassword) {
      return res.status(401).json({ authorized: false, error: "Wrong password." });
    }
    return res.status(200).json({ authorized: true });
  }

  // Trigger two-way ringing (Admin -> Caller OR Caller -> Admin)
  if (action === "ring") {
    const targetRoom = (room || "private-line-1").trim();
    callState = {
      direction: direction || "client-calling",
      room: targetRoom,
      callerName: (callerName || "Video Caller").trim().slice(0, 40),
      timestamp: Date.now(),
    };
    return res.status(200).json({ ok: true, room: targetRoom });
  }

  // Check if someone is calling right now
  if (action === "check-ring") {
    const isFresh = callState.direction !== "none" && Date.now() - callState.timestamp < 45000;
    return res.status(200).json({
      ringing: isFresh,
      direction: isFresh ? callState.direction : "none",
      room: callState.room,
      callerName: callState.callerName,
    });
  }

  // Clear ring when answered or declined
  if (action === "clear-ring") {
    callState = { direction: "none", room: "private-line-1", callerName: "Caller", timestamp: 0 };
    return res.status(200).json({ ok: true });
  }

  // Issue LiveKit Token
  if (action === "token") {
    const isAdmin = Boolean(password && password === expectedPassword);
    if (password && !isAdmin) {
      return res.status(401).json({ error: "Invalid password." });
    }
    if (!apiKey || !apiSecret || !livekitUrl) {
      return res.status(500).json({ error: "Missing LiveKit keys in Vercel." });
    }

    const roomName = (room || "private-line-1").trim();
    const identity = isAdmin
      ? `host-${crypto.randomBytes(3).toString("hex")}`
      : `guest-${crypto.randomBytes(3).toString("hex")}`;

    const token = createLiveKitToken(apiKey, apiSecret, roomName, identity, isAdmin);
    return res.status(200).json({ token, url: livekitUrl, room: roomName, isAdmin });
  }

  return res.status(400).json({ error: "Invalid request." });
};