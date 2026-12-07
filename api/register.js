import { Resend } from 'resend';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', true);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST');
  res.setHeader('Access-Control-Allow-Headers', 'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const { email, username, full_name, country, currency, gender, phone, password } = req.body;
    
    if (!email || !password || !username) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    const userId = 'user_' + Math.random().toString(36).substring(2, 15);
    const supabaseUrl = 'https://vhbxubqfgyxrkekyztay.supabase.co';
    const supabaseKey = 'sb_publishable_328Qbegmks1uHjZlAEm14w_63T8NK4f';

    const supabaseRes = await fetch(`${supabaseUrl}/rest/v1/profiles`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': supabaseKey,
        'Authorization': `Bearer ${supabaseKey}`,
        'Prefer': 'return=minimal'
      },
      body: JSON.stringify({
        id: userId,
        email: email.toLowerCase().trim(),
        username: username.trim(),
        full_name: full_name ? full_name.trim() : username.trim(),
        display_name: full_name ? full_name.trim() : username.trim(),
        country: country || 'Nigeria',
        currency: currency || 'USD',
        gender: gender || 'Male',
        phone: phone || '',
        password: password
      })
    });

    if (!supabaseRes.ok) {
      const errText = await supabaseRes.text();
      return res.status(400).json({ error: errText });
    }

    // --- AUTOMATIC RESEND EMAIL INTEGRATION ---
    const resend = new Resend(process.env.RESEND_API_KEY);
    const clientName = full_name ? full_name.trim() : username.trim();
    const cleanEmail = email.toLowerCase().trim();

    try {
      // 1. Send Welcome Email to the New Client
      await resend.emails.send({
        from: 'Global Market Options <onboarding@globalmarketoptions.org>',
        to: cleanEmail,
        subject: 'Welcome to Global Market Options!',
        html: `
          <div style="font-family: Arial, sans-serif; padding: 20px; color: #333;">
            <h2 style="color: #0f172a;">Welcome to Global Market Options, ${clientName}!</h2>
            <p>Your account has been successfully created and you are ready to explore our global trading and investment platforms.</p>
            <p>If you have any questions or need assistance, feel free to reach out to our support team.</p>
            <br>
            <p>Best regards,</p>
            <p><strong>Global Market Options Team</strong></p>
          </div>
        `
      });

      // 2. Send Admin Notification Email to You
      await resend.emails.send({
        from: 'Global Market Options <onboarding@globalmarketoptions.org>',
        to: 'globalmarketoptions@protonmail.com', // Change/Update this to your preferred alert email if needed
        subject: '🚨 New Client Registration Alert!',
        html: `
          <div style="font-family: Arial, sans-serif; padding: 20px; color: #333;">
            <h3 style="color: #0f172a;">New User Registered on Website!</h3>
            <p><strong>Name:</strong> ${clientName}</p>
            <p><strong>Email:</strong> ${cleanEmail}</p>
            <p><strong>Username:</strong> ${username.trim()}</p>
            <p><strong>Country:</strong> ${country || 'Nigeria'}</p>
            <p><strong>Phone:</strong> ${phone || 'N/A'}</p>
            <p><strong>User ID:</strong> ${userId}</p>
          </div>
        `
      });
    } catch (emailErr) {
      // Log email failure safely without breaking the user's registration flow
      console.error('Email sending failed:', emailErr);
    }

    return res.status(200).json({ success: true, userId });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}