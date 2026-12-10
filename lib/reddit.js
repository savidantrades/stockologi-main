// Reddit attention from ApeWisdom (free public API, counts ticker mentions across stock subreddits, rolling 24h).
// Cached at Cloudflare's edge for 15 minutes so pages never hammer it. Fails soft: returns [] on any error.
import { esc, cleanName, logo, scorePill, fmtMcap, shell, claimBox } from './render.js';

const API = 'https://apewisdom.io/api/v1.0/filter/all-stocks/page/';
const OPTS = { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; StockologiBot/1.0; +https://stockologi.com)', Accept: 'application/json' },
  cf: { cacheTtl: 900, cacheEverything: true } };
const NOT_STOCK = /\b(ETF|Trust|Fund|Index|ProShares|Direxion|iShares|SPDR)\b/i;
const unent = (s) => String(s || '').replace(/&amp;/g, '&').replace(/&#0?39;/g, "'").replace(/&quot;/g, '"');

export async function redditMentions() {
  try {
    const first = await fetch(API + 1, OPTS);
    if (!first.ok) return [];
    const j = await first.json();
    const pages = Math.min(Number(j.pages) || 1, 12);
    const rest = await Promise.all(Array.from({ length: pages - 1 }, (_, i) =>
      fetch(API + (i + 2), OPTS).then((r) => (r.ok ? r.json() : { results: [] })).catch(() => ({ results: [] }))));
    return [j, ...rest].flatMap((p) => p.results || []).map((r) => ({
      rank: Number(r.rank), ticker: String(r.ticker || '').toUpperCase(), name: unent(r.name),
      mentions: Number(r.mentions) || 0, prev: Number(r.mentions_24h_ago) || 0, upvotes: Number(r.upvotes) || 0,
      rank_prev: r.rank_24h_ago == null ? null : Number(r.rank_24h_ago),
    })).filter((r) => r.ticker && !NOT_STOCK.test(r.name));
  } catch {
    return [];
  }
}

// Directory rows (name, score) for a list of tickers, in one query.
export async function directoryRows(env, tickers) {
  if (!tickers.length) return {};
  try {
    const qs = tickers.map(() => '?').join(',');
    const r = await env.DB.prepare(`SELECT c.ticker, c.name, c.mcap, s.score, s.rank, s.status FROM companies c
      LEFT JOIN sleeper_scores s ON s.ticker = c.ticker WHERE c.ticker IN (${qs})`).bind(...tickers).all();
    return Object.fromEntries(r.results.map((x) => [x.ticker, x]));
  } catch {
    return {};
  }
}

// Top Sleepers that Reddit is not talking about at all.
export async function ignoredSleepers(env, mentioned, limit = 12) {
  try {
    const r = await env.DB.prepare(`SELECT s.ticker, s.score, s.news, s.reaction_x, c.name, c.mcap, c.sector FROM sleeper_scores s
      JOIN companies c ON c.ticker = s.ticker WHERE s.rank IS NOT NULL ORDER BY s.rank LIMIT 200`).all();
    return r.results.filter((x) => !mentioned.has(x.ticker)).slice(0, limit);
  } catch {
    return [];
  }
}

export const pctChange = (now, prev) => (prev > 0 ? Math.round((now / prev - 1) * 100) : null);
const chg = (now, prev) => {
  const p = pctChange(now, prev);
  if (p == null) return '<span class="up">New</span>';
  return `<span class="${p >= 0 ? 'up' : 'down'}">${p >= 0 ? '+' : ''}${p.toLocaleString()}%</span>`;
};
const rankMove = (r) => {
  if (r.rank_prev == null) return '<span class="up">New</span>';
  const d = r.rank_prev - r.rank;
  return d === 0 ? '<span class="d">&ndash;</span>' : `<span class="${d > 0 ? 'up' : 'down'}">${d > 0 ? '&#9650;' : '&#9660;'} ${Math.abs(d)}</span>`;
};

function nameCell(r, dir) {
  const d = dir[r.ticker];
  const tk = d ? `<a class="sym-link" href="/t/${r.ticker}">${logo(r.ticker, 'sm')}${r.ticker}</a>` : `<span class="sym-plain">${logo(r.ticker, 'sm')}${esc(r.ticker)}</span>`;
  return `<td>${tk}</td><td>${esc(d ? cleanName(d.name) : r.name)}${d ? ' <span class="intag">In directory</span>' : ''}</td>`;
}

function ignoredBlock(rows, title) {
  if (!rows.length) return '';
  return `
  <h3 class="sec">${title}</h3>
  <p class="sub" style="margin:-0.4rem 0 0.9rem">Top names on our Sleepers board with zero Reddit mentions in the last 24 hours. Real SEC filed news, nobody talking.</p>
  <div class="table-wrap" style="margin-top:0"><table class="dir sleepers">
    <thead><tr><th>Ticker</th><th>Company</th><th>Sleeper Score</th><th>News points, 90d</th><th>Reddit, 24h</th></tr></thead>
    <tbody>${rows.map((r) => `
      <tr><td><a class="sym-link" href="/t/${r.ticker}">${logo(r.ticker, 'sm')}${r.ticker}</a></td>
      <td><a href="/t/${r.ticker}">${esc(cleanName(r.name))}</a><div class="d">${esc(r.sector || '')} &middot; ${fmtMcap(r.mcap)}</div></td>
      <td>${scorePill(r.score)}</td><td class="d">${r.news}</td><td class="d">0</td></tr>`).join('')}
    </tbody></table></div>`;
}

const METHOD = 'Reddit counts are mentions of each ticker across stock subreddits over the last 24 hours, from ApeWisdom, refreshed about every 15 minutes. ETFs and funds are removed. A mention is not a recommendation, and a lot of mentions usually means a crowded trade, not an early one. Sleeper Scores are Stockologi’s weekly read of SEC filed news against trading attention. Nothing here is investment advice.';

// ---------- /reddit-stocks/ ----------
export function redditPage({ rows, dir, ignored, ok }) {
  const top = rows.slice(0, 50);
  const body = `
<header class="tk-head">
  <div class="kicker">Reddit stocks &middot; Live, last 24 hours</div>
  <h1 class="big">What Reddit is screaming about. <em>And what it is sleeping on.</em></h1>
  <p class="dek" style="max-width:680px">The 50 most mentioned stocks across Reddit's stock subs right now, ranked. Then the part nobody else shows you: names with real SEC filed news that Reddit has not said a word about.</p>
  <div class="chips"><a class="chip on" href="/reddit-stocks/">Most mentioned</a><a class="chip" href="/meme-stocks/">Meme stocks heating up</a><a class="chip" href="/sleepers/">Top Sleepers</a></div>
</header>
<div class="divider"></div>
<section class="tk">
  ${ok ? `<h3 class="sec" style="margin-top:0">Most mentioned on Reddit &middot; top ${top.length}</h3>
  <div class="table-wrap" style="margin-top:0"><table class="dir">
    <thead><tr><th>#</th><th>Ticker</th><th>Company</th><th>Mentions, 24h</th><th>vs prior 24h</th><th>Rank move</th><th>Upvotes</th><th>Sleeper</th></tr></thead>
    <tbody>${top.map((r, i) => `
      <tr><td class="d">${i + 1}</td>${nameCell(r, dir)}<td><b>${r.mentions.toLocaleString()}</b></td><td>${chg(r.mentions, r.prev)}</td><td>${rankMove(r)}</td>
      <td class="d">${r.upvotes.toLocaleString()}</td><td>${dir[r.ticker] ? scorePill(dir[r.ticker].status === 'scored' ? dir[r.ticker].score : null) : '<span class="d">&ndash;</span>'}</td></tr>`).join('')}
    </tbody></table></div>` : `<h2>Reddit data is <em>reloading.</em></h2><p class="sub">The mention feed did not answer. Try again in a few minutes.</p>`}
  ${ignoredBlock(ignored, 'Real news. Zero Reddit mentions.')}
  <h3 class="sec">How this works</h3>
  <p class="method" style="margin-top:0">${METHOD}</p>
  ${claimBox('', '')}
</section>`;
  return shell({
    title: 'Reddit stocks: most mentioned stocks on Reddit today | Stockologi',
    desc: 'The most mentioned stocks across Reddit stock subreddits in the last 24 hours, with mention change and rank moves, plus stocks with real news that Reddit is ignoring.',
    canonical: '/reddit-stocks/', body,
  });
}

// ---------- /meme-stocks/ ----------
// Heating up = biggest jump in mentions vs the prior 24h, with a floor so 1 to 3 is not a "spike".
export function memeRows(rows) {
  const hot = rows.filter((r) => r.mentions >= 15 && r.prev > 0 && r.mentions >= r.prev * 1.5)
    .map((r) => ({ ...r, x: r.mentions / r.prev })).sort((a, b) => b.x - a.x).slice(0, 30);
  const fresh = rows.filter((r) => r.mentions >= 10 && (r.prev === 0 || r.rank_prev == null))
    .sort((a, b) => b.mentions - a.mentions).slice(0, 15);
  return { hot, fresh };
}

export function memePage({ hot, fresh, dir, ignored, ok }) {
  const table = (list, spike) => `<div class="table-wrap" style="margin-top:0"><table class="dir">
    <thead><tr><th>Ticker</th><th>Company</th><th>Mentions, 24h</th><th>Prior 24h</th><th>${spike ? 'Spike' : 'Rank'}</th><th>Sleeper</th></tr></thead>
    <tbody>${list.map((r) => `
      <tr>${nameCell(r, dir)}<td><b>${r.mentions.toLocaleString()}</b></td><td class="d">${r.prev.toLocaleString()}</td>
      <td>${spike ? `<span class="up"><b>${r.x.toFixed(1)}x</b></span>` : `#${r.rank}`}</td>
      <td>${dir[r.ticker] ? scorePill(dir[r.ticker].status === 'scored' ? dir[r.ticker].score : null) : '<span class="d">&ndash;</span>'}</td></tr>`).join('')}
    </tbody></table></div>`;
  const body = `
<header class="tk-head">
  <div class="kicker">Meme stocks &middot; Live, last 24 hours</div>
  <h1 class="big">Meme stocks heating up <em>right now.</em></h1>
  <p class="dek" style="max-width:680px">Stocks where Reddit chatter jumped the most in the last 24 hours. This is where the crowd is running. Read the warning label before you run with it.</p>
  <div class="chips"><a class="chip" href="/reddit-stocks/">Most mentioned</a><a class="chip on" href="/meme-stocks/">Meme stocks heating up</a><a class="chip" href="/sleepers/">Top Sleepers</a></div>
</header>
<div class="divider"></div>
<section class="tk">
  ${ok ? `<h3 class="sec" style="margin-top:0">Biggest mention spikes &middot; at least 15 mentions, up 1.5x or more</h3>
  ${hot.length ? table(hot, true) : '<p class="sub">No real spikes right now. Quiet tape.</p>'}
  ${fresh.length ? `<h3 class="sec">New on Reddit's radar &middot; not mentioned 24 hours ago</h3>${table(fresh, false)}` : ''}` :
  `<h2>Reddit data is <em>reloading.</em></h2><p class="sub">The mention feed did not answer. Try again in a few minutes.</p>`}
  <div class="warn">
    <div class="kicker" style="color:var(--red)">The part the hype skips</div>
    <ul>
      <li>By the time a ticker spikes on Reddit, the early money is usually already in. Late buyers are often the exit liquidity.</li>
      <li>Mention spikes fade fast. Most names on this list will not be on it next week.</li>
      <li>Chatter is not news. Check whether the company actually filed anything with the SEC before you believe the story.</li>
      <li>Thin, crowded names can drop 30% or more in a day on no news at all.</li>
    </ul>
  </div>
  ${ignoredBlock(ignored, 'The opposite trade: real news, zero chatter')}
  <h3 class="sec">How this works</h3>
  <p class="method" style="margin-top:0">${METHOD}</p>
</section>`;
  return shell({
    title: 'Meme stocks today: biggest Reddit mention spikes | Stockologi',
    desc: 'Meme stocks heating up right now: the biggest jumps in Reddit mentions over the last 24 hours, new tickers on the radar, and the risks the hype skips.',
    canonical: '/meme-stocks/', body,
  });
}
