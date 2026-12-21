// Step 2 of every signup. GET shows a button, POST saves the contact.
// The button matters: mail scanners open every link in an email, and a plain link would confirm for them.
// Env: BREVO_API_KEY, RETAIL_LIST_ID (Orphan Sheet list, needed for people to land on a list), ISSUER_LIST_ID (optional)
import { readToken, brevo } from '../lib/signup.js';
import { shell, esc } from '../lib/render.js';

const page = (h1, dek, extra = '', status = 200) => new Response(shell({
  title: `${h1} | Stockologi`, desc: 'Confirm your email.', canonical: '/confirm',
  head: '<meta name="robots" content="noindex">',
  body: `<header class="tk-head"><div class="kicker">The Orphan Sheet</div><h1 style="font-size:2.4rem">${h1}</h1><p class="dek">${dek}</p>${extra}</header>`,
}), { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });

const expired = () => page('That link is no good.', 'It is more than 7 days old or got cut off. Sign up again and we will send a new one.',
  '<p><a href="/">Back to Stockologi</a></p>', 400);

export async function onRequestGet({ request, env }) {
  const c = new URL(request.url).searchParams.get('c');
  const d = await readToken(env, c);
  if (!d) return expired();
  return page('One last tap.', `Confirm ${esc(d.e)}.`, `<form method="post" action="/confirm" style="margin-top:1.4rem">
    <input type="hidden" name="c" value="${esc(c)}">
    <button type="submit" style="background:var(--gold);color:#fff;border:0;border-radius:4px;padding:0.85rem 1.6rem;font:inherit;font-weight:600;cursor:pointer">Confirm my email</button></form>`);
}

export async function onRequestPost({ request, env }) {
  const d = await readToken(env, (await request.formData()).get('c'));
  if (!d) return expired();
  try {
    const raw = d.k === 'issuer' ? env.ISSUER_LIST_ID : env.RETAIL_LIST_ID;
    const listId = Number(raw) || null;
    if (!listId) console.error(`No Brevo list set for ${d.k} signups: contact saved but on no list`);
    const source = d.k === 'issuer' ? `stockologi.com coverage submission${d.t ? ' ' + d.t : ''}`
      : d.k === 'watch' ? `stockologi.com watch ${d.t}` : 'stockologi.com orphan sheet signup';

    await brevo(env, 'contacts', {
      email: d.e,
      attributes: { SOURCE: `${source}${d.r ? ' | ' + d.r : ''} | confirmed` },
      ...(listId ? { listIds: [listId] } : {}),
      updateEnabled: true,
    });

    // Our own record of who watches or claims what. Never block the signup on it.
    if (env.DB && d.t && d.k !== 'retail') {
      await env.DB.prepare(`INSERT OR IGNORE INTO ${d.k === 'watch' ? 'watches' : 'claims'} (email, ticker, ref, created_at) VALUES (?, ?, ?, ?)`)
        .bind(d.e, d.t, d.r, new Date().toISOString()).run().catch((e) => console.error(e));
    }
  } catch (err) {
    console.error(err);
    return page('Something broke.', 'Try the link again in a minute, or email hello@stockologi.com.', '', 500);
  }
  if (d.k === 'issuer') return page('Submission confirmed.', 'If it fits, it goes in the queue and we reply from hello@stockologi.com.');
  const t = esc(d.t);
  return page('You\'re in.', d.k === 'watch' ? `You will hear when ${t} files. The Orphan Sheet lands Mondays.` : 'The next sheet lands Monday.',
    `<p><a href="${d.k === 'watch' ? `/t/${t}` : '/sleepers/'}">${d.k === 'watch' ? `Back to ${t}` : 'See this week\'s Top Sleepers'} &rarr;</a></p>`);
}
