// GET /meme-stocks/ -> biggest Reddit mention spikes (24h) and new names on the radar
import { redditMentions, directoryRows, ignoredSleepers, memeRows, memePage } from '../../lib/reddit.js';

export async function onRequestGet({ env }) {
  const rows = await redditMentions();
  const { hot, fresh } = memeRows(rows);
  const [dir, ignored] = await Promise.all([
    directoryRows(env, [...hot, ...fresh].map((r) => r.ticker)),
    ignoredSleepers(env, new Set(rows.map((r) => r.ticker)), 8),
  ]);
  return new Response(memePage({ hot, fresh, dir, ignored, ok: rows.length > 0 }), {
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': rows.length ? 'public, max-age=600' : 'no-store' },
  });
}
