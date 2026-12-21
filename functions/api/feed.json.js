// GET /api/feed.json -> the homepage signal feed. Newest first, four kinds of signal:
//   news    a directory company filed a press release (8-K / 6-K exhibit)
//   woke    Sleeper Score fell 12+ points week over week (attention caught up)
//   asleep  Sleeper Score rose 12+ points (news kept coming, attention left)
//   reddit  Reddit mentions of a directory company doubled (or appeared) in 24h
//   flag    a filing worth a closer read (bankruptcy, delisting notice, restatement, impairment, debt acceleration)
import { cleanName, ITEMS } from '../../lib/render.js';
import { redditMentions } from '../../lib/reddit.js';

const RED = ['1.03', '2.04', '2.06', '3.01', '4.02'];
const plain = (items) => String(items || '').split(',').map((i) => ITEMS[i.trim()]?.[0]).filter(Boolean);
const safe = (p) => p.then((r) => r.results || []).catch(() => []);

export async function onRequestGet({ env }) {
  const since = new Date(Date.now() - 14 * 864e5).toISOString().slice(0, 10);
  const today = new Date().toISOString().slice(0, 10);

  const [news, moves, flags, reddit, dir] = await Promise.all([
    safe(env.DB.prepare(`SELECT r.ticker, r.date, r.title, r.items, c.name, s.score, s.status FROM releases r
      JOIN companies c ON c.ticker = r.ticker LEFT JOIN sleeper_scores s ON s.ticker = r.ticker
      WHERE r.date >= ? ORDER BY r.date DESC LIMIT 40`).bind(since).all()),
    safe(env.DB.prepare(`SELECT s.ticker, s.asof, s.score, h.score AS prev, c.name FROM sleeper_scores s
      JOIN sleeper_history h ON h.ticker = s.ticker
        AND h.asof = (SELECT MAX(asof) FROM sleeper_history WHERE asof < (SELECT MAX(asof) FROM sleeper_scores))
      JOIN companies c ON c.ticker = s.ticker
      WHERE s.status = 'scored' AND ABS(s.score - h.score) >= 12 ORDER BY ABS(s.score - h.score) DESC LIMIT 10`).all()),
    safe(env.DB.prepare(`SELECT f.ticker, f.date, f.items, c.name FROM filings f JOIN companies c ON c.ticker = f.ticker
      WHERE f.date >= ? AND (${RED.map(() => "(',' || REPLACE(f.items, ' ', '') || ',') LIKE ?").join(' OR ')})
      ORDER BY f.date DESC LIMIT 6`).bind(since, ...RED.map((x) => `%,${x},%`)).all()),
    redditMentions(),
    safe(env.DB.prepare(`SELECT c.ticker, c.name, s.score, s.status FROM companies c LEFT JOIN sleeper_scores s ON s.ticker = c.ticker`).all()),
  ]);

  const byT = Object.fromEntries(dir.map((d) => [d.ticker, d]));
  const sc = (d) => (d && d.status === 'scored' ? d.score : null);
  const items = [];

  for (const r of news) {
    items.push({ type: 'news', ticker: r.ticker, name: cleanName(r.name), date: r.date, title: r.title,
      detail: plain(r.items).slice(0, 2).join(' · ') || 'Press release', score: r.status === 'scored' ? r.score : null });
  }
  for (const m of moves) {
    const woke = m.score < m.prev;
    items.push({ type: woke ? 'woke' : 'asleep', ticker: m.ticker, name: cleanName(m.name), date: m.asof,
      title: woke ? `${m.ticker} is waking up. Sleeper Score ${m.prev} to ${m.score}.` : `${m.ticker} is falling asleep. Sleeper Score ${m.prev} to ${m.score}.`,
      detail: woke ? 'Trading attention caught up with the news this week' : 'News kept coming, the market looked away', score: m.score });
  }
  for (const f of flags) {
    items.push({ type: 'flag', ticker: f.ticker, name: cleanName(f.name), date: f.date,
      title: `${f.ticker} filed: ${plain(f.items).filter((x, i, a) => a.indexOf(x) === i).join(', ')}`,
      detail: 'Filing worth a closer read', score: sc(byT[f.ticker]) });
  }
  const spikes = reddit.filter((r) => byT[r.ticker] && r.mentions >= 5 && (r.prev === 0 || r.mentions >= r.prev * 2))
    .sort((a, b) => b.mentions - a.mentions).slice(0, 8);
  for (const r of spikes) {
    items.push({ type: 'reddit', ticker: r.ticker, name: cleanName(byT[r.ticker].name), date: today,
      title: r.prev ? `Reddit mentions of ${r.ticker} up ${Math.round((r.mentions / r.prev - 1) * 100)}% in 24 hours` : `Reddit just found ${r.ticker}: ${r.mentions} mentions in 24 hours`,
      detail: `${r.mentions} mentions, ${r.prev} the day before`, score: sc(byT[r.ticker]) });
  }

  // Newest first. Same day: reddit and score moves lead, they are the live signals.
  const order = { reddit: 0, woke: 1, asleep: 1, flag: 2, news: 3 };
  items.sort((a, b) => (b.date || '').localeCompare(a.date || '') || order[a.type] - order[b.type]);

  const stats = await env.DB.prepare(`SELECT (SELECT COUNT(*) FROM companies) AS companies,
      (SELECT COUNT(*) FROM sleeper_scores WHERE status = 'scored') AS scored,
      (SELECT COUNT(*) FROM releases WHERE date >= ?) AS releases_14d`).bind(since).first().catch(() => null);

  return new Response(JSON.stringify({ asof: today, stats, items: items.slice(0, 40) }), {
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=600', 'Access-Control-Allow-Origin': '*' },
  });
}
