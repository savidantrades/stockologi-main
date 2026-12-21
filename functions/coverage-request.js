// Step 1 of every signup on stockologi.com. Checks the sender is a person, then emails a confirm link.
// Step 2 is /confirm: only that saves the contact.
//   type "retail" -> Orphan Sheet signup
//   type "issuer" -> coverage submission or page claim (email + ticker)
//   type "watch"  -> watch a ticker from its directory page (email + ticker)
// GET returns the public Turnstile site key for /assets/sheet.js.
// Env: BREVO_API_KEY (required)
// Env: TURNSTILE_SITE_KEY + TURNSTILE_SECRET_KEY (set both; without them there is no bot check)
// Env: CONFIRM_SECRET (optional, signs confirm links; falls back to BREVO_API_KEY)
import { signToken, brevo, humanCheck } from '../lib/signup.js';

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

const shell = (title, inner) => `<!DOCTYPE html>
<html><head><meta charset="UTF-8"></head>
<body style="margin:0;padding:0;background:#f7f4ec;font-family:Arial,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#f7f4ec;padding:40px 20px;"><tr><td align="center">
<table width="580" cellpadding="0" cellspacing="0" style="max-width:580px;width:100%;">
  <tr><td style="padding-bottom:24px;border-bottom:1px solid rgba(30,28,20,0.10);">
    <div style="font-family:monospace;font-size:11px;letter-spacing:0.2em;color:#9a7420;text-transform:uppercase;margin-bottom:8px;">Stockologi &middot; The Orphan Sheet</div>
    <div style="font-size:24px;font-weight:600;color:#1d1b16;line-height:1.2;">${title}</div>
  </td></tr>
  <tr><td style="padding:24px 0;font-size:15px;color:#4a473f;line-height:1.8;">${inner}</td></tr>
  <tr><td style="padding-top:20px;border-top:1px solid rgba(30,28,20,0.10);font-size:11px;color:#77736a;line-height:1.7;">
    Stockologi is independent retail media and entertainment, not financial advice. Sponsored content is always labelled with compensation disclosed.<br>
    Save <strong style="color:#4a473f;">hello@stockologi.com</strong> to your contacts so we don't land in spam.
  </td></tr>
</table></td></tr></table></body></html>`;

const COPY = {
  retail: () => ({
    subject: 'Confirm your spot on the Orphan Sheet', title: 'One tap and you\'re in.', button: 'Confirm my email',
    text: 'Every Monday you get the Orphan Sheet: US and Canadian small and mid caps putting out real news while the market looks the other way.',
  }),
  watch: (t) => ({
    subject: `Confirm: watch ${t} on Stockologi`, title: `Watch ${t}.`, button: `Watch ${t}`,
    text: `Confirm and you'll get an email when ${t} files a new press release. You also get the Orphan Sheet every Monday.`,
  }),
  issuer: (t) => ({
    subject: `Confirm your submission${t ? ': ' + t : ''}`, title: 'Confirm your submission.', button: 'Confirm submission',
    text: `Confirm this is your email and ${t || 'your company'} goes in the queue. We screen for US and Canadian listings above $300M market cap. Editorial picks are not for sale.`,
  }),
};

const confirmEmail = (c, link) => shell(c.title, `
  <p style="margin:0 0 20px;">${c.text}</p>
  <p style="margin:0 0 20px;"><a href="${link}" style="display:inline-block;background:#9a7420;color:#ffffff;text-decoration:none;font-weight:600;padding:12px 22px;border-radius:4px;">${c.button}</a></p>
  <p style="margin:0;font-size:13px;color:#77736a;">Didn't sign up? Ignore this. You are not on any list and we won't email you again. The link works for 7 days.</p>`);

export function onRequestGet({ env }) {
  return json({ sitekey: (env.TURNSTILE_SECRET_KEY && env.TURNSTILE_SITE_KEY) || null });
}

export async function onRequestPost({ request, env }) {
  try {
    const url = new URL(request.url);
    // Browsers always send Origin on this POST. The December bots never loaded a page.
    let origin = '';
    try { origin = new URL(request.headers.get('Origin') || '').host; } catch {}
    if (origin !== url.host) return json({ error: 'Bad origin' }, 403);

    const { email: rawEmail, type, ticker, ref, stk_hp: trap, token } = await request.json();
    if (trap) return json({ success: true }); // hidden field, people never fill it in

    const email = String(rawEmail || '').trim().toLowerCase();
    if (email.length > 254 || !/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(email)) return json({ error: 'Invalid email' }, 400);
    const kind = type === 'issuer' ? 'issuer' : type === 'watch' ? 'watch' : 'retail';
    const cleanTicker = String(ticker || '').toUpperCase().replace(/[^A-Z0-9.:\-]/g, '').slice(0, 12);
    if (kind === 'watch' && !cleanTicker) return json({ error: 'No ticker' }, 400);
    // ref = "utm_source/utm_campaign/utm_content | landing page", sent by /assets/sheet.js
    const cleanRef = String(ref || '').replace(/[^\w\s\/|.:\-]/g, '').slice(0, 160);

    if (!(await humanCheck(env, token, request.headers.get('CF-Connecting-IP')))) return json({ error: 'Bot check failed' }, 403);

    const c = await signToken(env, { e: email, k: kind, t: cleanTicker, r: cleanRef });
    const base = url.hostname === 'ir.stockologi.com' ? 'https://stockologi.com' : url.origin;
    const copy = COPY[kind](cleanTicker);
    await brevo(env, 'smtp/email', {
      sender: { name: 'Stockologi', email: 'hello@stockologi.com' },
      replyTo: { email: 'hello@stockologi.com' },
      to: [{ email }],
      subject: copy.subject,
      htmlContent: confirmEmail(copy, `${base}/confirm?c=${c}`),
    });

    if (kind === 'issuer') {
      // Heads up now, so an issuer who never taps confirm is still seen
      await brevo(env, 'smtp/email', {
        sender: { name: 'Stockologi Site', email: 'hello@stockologi.com' },
        to: [{ email: 'hello@stockologi.com' }],
        replyTo: { email },
        subject: `New coverage submission (not confirmed yet): ${cleanTicker || 'no ticker'} from ${email}`,
        textContent: `Ticker: ${cleanTicker || 'not given'}\nEmail: ${email}\nTime: ${new Date().toISOString()}`,
      }).catch((e) => console.error(e));
    }
    return json({ success: true });
  } catch (err) {
    console.error(err);
    return json({ error: 'Signup failed' }, 500);
  }
}
