// GET /api/tickers.json -> [[ticker, name, score|null], ...] for the homepage search box
import { cleanName } from '../../lib/render.js';

export async function onRequestGet({ env }) {
  const r = await env.DB.prepare(`SELECT c.ticker, c.name, CASE WHEN s.status = 'scored' THEN s.score END AS score
    FROM companies c LEFT JOIN sleeper_scores s ON s.ticker = c.ticker ORDER BY c.mcap DESC`).all();
  return new Response(JSON.stringify(r.results.map((x) => [x.ticker, cleanName(x.name), x.score])), {
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=3600' },
  });
}
