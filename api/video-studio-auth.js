export default function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const { password } = req.body || {};
  const expectedPassword = process.env.VIDEO_STUDIO_PASSWORD;

  if (!expectedPassword) {
    return res.status(500).json({ error: "VIDEO_STUDIO_PASSWORD not configured" });
  }

  if (!password || password !== expectedPassword) {
    return res.status(401).json({ error: "Invalid studio password" });
  }

  return res.status(200).json({
    authorized: true,
    sessionToken: Buffer.from(`${Date.now()}:video-studio`).toString("base64"),
  });
}