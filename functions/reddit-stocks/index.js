// GET /reddit-stocks/ -> most mentioned stocks on Reddit (24h), plus top Sleepers Reddit ignores
import { redditMentions, directoryRows, ignoredSleepers, redditPage } from '../../lib/reddit.js';

export async function onRequestGet({ env }) {
  const rows = await redditMentions();
  const [dir, ignored] = await Promise.all([
    directoryRows(env, rows.slice(0, 50).map((r) => r.ticker)),
    ignoredSleepers(env, new Set(rows.map((r) => r.ticker))),
  ]);
  return new Response(redditPage({ rows, dir, ignored, ok: rows.length > 0 }), {
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': rows.length ? 'public, max-age=600' : 'no-store' },
  });
}
