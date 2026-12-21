// GET /t/GEVO     -> ticker page (HTML)
// GET /t/GEVO.md  -> agent readable markdown twin
import { cached } from '../../lib/cache.js';
import { tickerPage, tickerMd, shell, esc } from '../../lib/render.js';

const HDR = { 'Cache-Control': 'public, max-age=900' };

// Sleeper Score row plus place within its sector. Empty if the table is not loaded yet, so pages never break.
async function sleeperFor(ctx, t, sector) {
  const { env } = ctx;
  try {
    const s = await env.DB.prepare('SELECT * FROM sleeper_scores WHERE ticker = ?').bind(t).first();
    if (!s || s.rank == null) return { s: s || null, place: null };
    if (!sector) {
      const of = await cached(ctx, 'ranked', async () =>
        (await env.DB.prepare('SELECT COUNT(*) AS n FROM sleeper_scores WHERE rank IS NOT NULL').first())?.n || 0);
      return { s, place: { pos: s.rank, of, sector: '' } };
    }
    // Every rank in the sector, read once per sector instead of counted twice per page.
    const ranks = await cached(ctx, `ranks:${sector}`, async () =>
      (await env.DB.prepare(`SELECT x.rank AS r FROM sleeper_scores x JOIN companies c ON c.ticker = x.ticker
        WHERE c.sector = ? AND x.rank IS NOT NULL`).bind(sector).all()).results.map((x) => x.r));
    return { s, place: { pos: ranks.filter((r) => r < s.rank).length + 1, of: ranks.length, sector } };
  } catch {
    return { s: null, place: null };
  }
}

export async function onRequestGet(ctx) {
  const { params, env } = ctx;
  let raw = String(params.ticker || '');
  const wantMd = raw.toLowerCase().endsWith('.md');
  const t = raw.replace(/\.md$/i, '').toUpperCase().replace(/[^A-Z0-9.\-]/g, '');

  const c = await env.DB.prepare('SELECT * FROM companies WHERE ticker = ?').bind(t).first();
  if (!c) {
    return new Response(shell({
      title: `${t} not in the directory | Stockologi`, desc: 'Ticker not found.', canonical: '/t/',
      body: `<header class="tk-head"><div class="kicker">Not found</div><h1 style="font-size:2.4rem">${esc(t)} is not in the directory.</h1><p class="dek">We cover US listed US and Canadian companies from $300M to $3B. <a href="/t/">Search the directory</a>.</p></header>`,
    }), { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  }

  const [rel, fil, tape, sl, street] = await Promise.all([
    env.DB.prepare('SELECT date, form, items, title, url FROM releases WHERE ticker = ? ORDER BY date DESC LIMIT 10').bind(t).all(),
    env.DB.prepare('SELECT date, form, items, acc FROM filings WHERE ticker = ? ORDER BY date DESC LIMIT 10').bind(t).all(),
    env.DB.prepare('SELECT * FROM pr_tape WHERE ticker = ?').bind(t).first(),
    sleeperFor(ctx, t, c.sector),
    env.DB.prepare('SELECT * FROM targets WHERE ticker = ?').bind(t).first().catch(() => null),
  ]);
  if (street) sl.street = street;

  if (wantMd) {
    return new Response(tickerMd(c, rel.results, fil.results, tape, sl.s, sl.place), { headers: { ...HDR, 'Content-Type': 'text/markdown; charset=utf-8' } });
  }
  return new Response(tickerPage(c, rel.results, fil.results, tape, sl.s, sl.place, sl.street), { headers: { ...HDR, 'Content-Type': 'text/html; charset=utf-8' } });
}
