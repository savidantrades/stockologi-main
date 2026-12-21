// Signup plumbing shared by /coverage-request (step 1) and /confirm (step 2).
// Nothing is saved until the person taps confirm, so a stranger's address can never land on a list.
const TTL_MS = 7 * 864e5;
const enc = new TextEncoder();

const toB64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

function hmacKey(env) {
  const secret = env.CONFIRM_SECRET || env.BREVO_API_KEY;
  if (!secret) throw new Error('No CONFIRM_SECRET or BREVO_API_KEY');
  return crypto.subtle.importKey('raw', enc.encode(`confirm:${secret}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

export async function signToken(env, data, now = Date.now()) {
  const body = toB64(enc.encode(JSON.stringify({ ...data, x: now + TTL_MS })));
  return `${body}.${toB64(await crypto.subtle.sign('HMAC', await hmacKey(env), enc.encode(body)))}`;
}

// The signed data, or null if the link was altered, cut off or is past its week.
export async function readToken(env, token, now = Date.now()) {
  const key = await hmacKey(env);
  try {
    const [body, sig] = String(token || '').split('.');
    if (!(await crypto.subtle.verify('HMAC', key, fromB64(sig), enc.encode(body)))) return null;
    const data = JSON.parse(new TextDecoder().decode(fromB64(body)));
    return data.x > now ? data : null;
  } catch {
    return null;
  }
}

export async function brevo(env, path, body) {
  const res = await fetch(`https://api.brevo.com/v3/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'api-key': env.BREVO_API_KEY },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Brevo ${path} ${res.status}: ${await res.text()}`);
}

// Turnstile. Returns true when the token is good. Not configured: true, with a loud log line.
export async function humanCheck(env, token, ip) {
  if (!env.TURNSTILE_SECRET_KEY) {
    console.error('TURNSTILE_SECRET_KEY is not set: signup forms have no bot check');
    return true;
  }
  if (!token) return false;
  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret: env.TURNSTILE_SECRET_KEY, response: token, remoteip: ip || undefined }),
    });
    return (await res.json()).success === true;
  } catch (e) {
    console.error('Turnstile check failed', e);
    return false;
  }
}
