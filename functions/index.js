// GET / -> static index.html with "This week's #1 Sleeper" injected server side (HTMLRewriter),
// so the hook number is in the HTML for people and crawlers, no flash, no client fetch.
//
// The pick: on this week's Top Sleepers board (top 60), 3+ analysts, more buys than holds and sells,
// price $2 or more, Street upside between 15% and 150% (wider than that is usually a stale or broken target).
// Highest upside wins, but names Reddit is already loud on (over 5 mentions) drop to the back. Runner ups are the next three.
import { esc, cleanName, logo, fmtMcap, fmtDate, scoreColor, verdict, scorePill } from '../lib/render.js';
import { redditMentions } from '../lib/reddit.js';

const PICK_SQL = `SELECT s.ticker, s.score, s.rank, s.asof, c.name, c.sector, c.mcap,
    t.price, t.price_asof, t.target, t.low, t.high, t.buy, t.hold, t.sell, t.analysts, t.upside,
    (SELECT title FROM releases r WHERE r.ticker = s.ticker ORDER BY r.date DESC LIMIT 1) AS rtitle,
    (SELECT date FROM releases r WHERE r.ticker = s.ticker ORDER BY r.date DESC LIMIT 1) AS rdate
  FROM sleeper_scores s JOIN companies c ON c.ticker = s.ticker JOIN targets t ON t.ticker = s.ticker
  WHERE s.rank IS NOT NULL AND s.rank <= 60 AND t.analysts >= 3 AND t.buy > t.hold + t.sell
    AND t.price >= 2 AND t.upside BETWEEN 15 AND 150
  ORDER BY t.upside DESC LIMIT 12`;

const money = (v) => `$${Number(v).toFixed(2)}`;
const times = (n) => (n === 1 ? '1 time' : `${n} times`);

function pickHtml(p, mentions, rest, restMentions) {
  const [word, line] = verdict(p.score);
  const mix = [p.buy && `${p.buy} buy`, p.hold && `${p.hold} hold`, p.sell && `${p.sell} sell`].filter(Boolean).join(', ');
  return `
  <div class="kicker">This week's #1 pick from the Sleepers board &middot; Week of ${fmtDate(p.asof)}</div>
  <h1>Wall Street sees <em class="pos">+${Math.round(p.upside)}%</em> on ${esc(p.ticker)}. <span class="h1b">Reddit mentioned it <em>${times(mentions)}</em> today.</span></h1>
  <a class="pick" href="/t/${esc(p.ticker)}" style="--c:${scoreColor(p.score)}">
    <div class="pick-id">${logo(p.ticker)}<div><b>${esc(p.ticker)}</b><span>${esc(cleanName(p.name))}</span><i>${esc(p.sector || '')} &middot; ${fmtMcap(p.mcap)}</i></div>
      <div class="ring" style="--p:${p.score}"><b>${p.score}</b><i>/100</i></div></div>
    <div class="pick-stats">
      <div><span class="k">Street target</span><span class="v pos">${money(p.target)}</span><span class="s">vs ${money(p.price)} close ${fmtDate(p.price_asof)}</span></div>
      <div><span class="k">Analysts</span><span class="v">${p.analysts}</span><span class="s">${mix}</span></div>
      <div><span class="k">Sleeper Score</span><span class="v" style="color:var(--c)">${word}</span><span class="s">${line}</span></div>
    </div>
    ${p.rtitle ? `<div class="pick-news"><span class="k">Latest news &middot; ${fmtDate(p.rdate)}</span>${esc(p.rtitle)}</div>` : ''}
    <div class="pick-cta">See why the market is asleep on it &rarr;</div>
  </a>
  ${rest.length ? `<div class="runners"><div class="runners-k">More on the board Wall Street likes</div><div class="runners-row">${rest.map((r, i) => `
    <a class="runner" href="/t/${esc(r.ticker)}">${logo(r.ticker, 'sm')}<b>${esc(r.ticker)}</b>${scorePill(r.score)}
      <span class="pos">+${Math.round(r.upside)}% Street</span><span class="d">${times(restMentions[i])} on Reddit</span></a>`).join('')}</div></div>` : ''}
  <p class="pick-fine">Targets are the Wall Street consensus from Nasdaq analyst data, against the last close. Analyst targets miss all the time. Reddit counts cover the last 24 hours across stock subs. This is a screen, not advice.</p>`;
}

export async function onRequestGet({ request, env, next }) {
  const page = await next();
  let picks = [];
  try { picks = (await env.DB.prepare(PICK_SQL).all()).results || []; } catch { /* targets not loaded yet: static hero stays */ }
  if (!picks.length) return page;

  const reddit = await redditMentions();
  const m = Object.fromEntries(reddit.map((r) => [r.ticker, r.mentions]));
  const quiet = (r) => (m[r.ticker] || 0) <= 5;
  const [p, ...rest] = [...picks.filter(quiet), ...picks.filter((r) => !quiet(r))].slice(0, 4);
  const html = pickHtml(p, m[p.ticker] || 0, rest, rest.map((r) => m[r.ticker] || 0));

  const out = new HTMLRewriter()
    .on('#pick', { element(el) { el.setInnerContent(html, { html: true }); } })
    .on('title', { element(el) { el.setInnerContent(`Wall Street sees +${Math.round(p.upside)}% on ${p.ticker}. Reddit is not looking. | Stockologi`); } })
    .transform(page);
  const res = new Response(out.body, out);
  res.headers.set('Content-Type', 'text/html; charset=utf-8');
  res.headers.set('Cache-Control', 'public, max-age=600');
  return res;
}
