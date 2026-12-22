// Dereklander Stock website (SplitStream r185): price graph, leaderboards, latest trades, and ?view=ticker for OBS.
// Static on purpose, so this folder can go on GitHub Pages as it is: everything comes from ONE file next to this
// page, data/market.json. SplitStream writes that file into its stocks-website/data/ folder (upload it to update the
// website), and on your own PC (http://127.0.0.1:8765/stocks/) it serves the same file live, so the OBS ticker is
// always current. r191: with "Update the website by itself" on in card 24, SplitStream uploads the data to its own
// branch (market-data) of this website's repository, and the page on the web reads that, so nothing has to be pushed by
// hand and no page rebuild is waited for; data/market.json is then only the starting point and the fallback. Buying and selling here is a later addition: this page only shows the market.
const DATA_URL = 'data/market.json';
const params = new URLSearchParams(location.search);
const ticker = params.get('view') === 'ticker';
const local = ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);
document.body.classList.toggle('ticker', ticker);
const $ = (id) => document.getElementById(id);
const RANGES = [1, 7, 14, 30, 91, 182, 365, 1095, 0];   // 1D 1W 2W 1M 3M 6M 1Y 3Y All (0 = everything)
let days = 1;
try { days = Number(localStorage.getItem('stocks.days') || 1); } catch { /* storage blocked (some OBS / private windows): stay on 1D */ }
if (!Number.isFinite(days) || !RANGES.includes(days)) days = 1;
let market = null;
let summary = null;
const money = (value) => `${(Number(value) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${summary?.currency || ''}`.trim();
const pct = (value) => { const n = Number(value) || 0; return `${n > 0.0049 ? '+' : n < -0.0049 ? '−' : '±'}${Math.abs(n).toFixed(1)}%`; };
const when = (t) => new Date(t * 1000).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const whenDay = (t) => new Date(t * 1000).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });
const ago = (t) => {
  const minutes = Math.max(0, Math.round((nowSeconds() - t) / 60));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} h ago` : when(t);
};
// "Running 1 year, 2 months, 3 days" since the market started (counted in calendar days, months and years).
function runningFor(startSeconds) {
  const start = new Date(startSeconds * 1000), now = new Date(nowSeconds() * 1000);
  // r192: whole months first (Jan 31 + 1 month = the last day of February), then the days that are left.
  const day = (d) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000;
  const plus = (m) => { const last = new Date(start.getFullYear(), start.getMonth() + m + 1, 0); return new Date(last.getFullYear(), last.getMonth(), Math.min(start.getDate(), last.getDate())); };
  let all = (now.getFullYear() - start.getFullYear()) * 12 + now.getMonth() - start.getMonth();
  if (day(plus(all)) > day(now)) all -= 1;
  if (!(all >= 0)) return 'Running since today';
  const years = Math.floor(all / 12), months = all % 12, days = day(now) - day(plus(all));
  const parts = [[years, 'year'], [months, 'month'], [days, 'day']].filter(([n]) => n > 0).map(([n, word]) => `${n} ${word}${n === 1 ? '' : 's'}`);
  return parts.length ? `Running ${parts.join(', ')}` : 'Running since today';
}
const usable = (data) => !!data && typeof data === 'object' && Number.isFinite(data.generated_at) && Number.isFinite(data.summary?.price)
  && Array.isArray(data.history?.all?.points) && Array.isArray(data.history?.month?.points) && Array.isArray(data.boards?.value) && Array.isArray(data.boards?.shares);
// r192: the time now, also when this PC's clock is wrong (the website's own answers carry the right time).
let clockOff = 0;
const nowSeconds = () => Date.now() / 1000 + clockOff;
// SplitStream uploads at least every 5 minutes while live and every hour otherwise: much older = it isn't running.
const age = () => nowSeconds() - market.generated_at;
const isOld = () => age() > (market.summary.live ? 900 : 4500) + 2 * (Number(market.update_every) || 0);
// Every request gives up after 20 s, so a hanging one can't stop the updates.
const get = (url, options = {}) => fetch(url, { cache: 'no-store', ...options, ...(typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? { signal: AbortSignal.timeout(20000) } : {}) });
// --- r191: the newest data, straight from the market-data branch ---
// GitHub's API always has the newest upload but allows 60 requests an hour per viewer, so the page asks every 60 s and
// slows down when little is left. raw.githubusercontent.com has no such limit but can be 5 minutes behind: the fallback.
const LIVE_EVERY = 60;
let apiNext = 0, liveMissingUntil = 0, nextCheck = 0, pagesNext = 0, busySince = 0;   // seconds
let marketFrom = '';   // where `market` came from: 'api', 'raw' or 'pages'
const clean = (text, pattern) => (typeof text === 'string' && pattern.test(text) && !text.includes('..') ? text : '');
function liveSource() {
  if (local) return null;
  const given = market?.live;
  const repo = clean(given?.repo, /^[\w-]+\/[\w.-]+$/), branch = clean(given?.branch, /^[\w./-]+$/), path = clean(given?.path, /^[\w./-]+$/);
  if (repo && branch && path) return { repo, branch, path };
  const host = location.hostname.match(/^([a-z0-9-]+)\.github\.io$/i);
  if (!host) return null;
  const folder = clean(location.pathname.split('/')[1] || '', /^[\w.-]+$/);
  return { repo: `${host[1]}/${folder && !/\.html?$/i.test(folder) ? folder : location.hostname}`, branch: 'market-data', path: 'market.json' };
}
async function loadLive(source) {
  const now = Date.now() / 1000;
  if (now >= apiNext) {
    try {
      const response = await get(`https://api.github.com/repos/${source.repo}/contents/${source.path}?ref=${encodeURIComponent(source.branch)}`,
        { headers: { Accept: 'application/vnd.github.raw+json' } });
      const left = Number(response.headers.get('x-ratelimit-remaining') ?? 60), reset = (Number(response.headers.get('x-ratelimit-reset')) || now + clockOff + 600) - clockOff;
      apiNext = now + (left > 0 ? Math.min(600, Math.max(LIVE_EVERY - 2, (reset - now) / left)) : Math.min(3600, Math.max(60, reset - now)));
      if (response.ok) { const data = await response.json(); if (usable(data)) return { data, from: 'api' }; }
      if (response.status === 404) { liveMissingUntil = now + (marketFrom === 'api' ? 60 : 300); return null; }   // not turned on (yet): look again in 5 minutes
      if (response.status === 403 || response.status === 429) apiNext = Math.max(apiNext, now + 300);
    } catch { apiNext = now + LIVE_EVERY - 2; }
  }
  const response = await get(`https://raw.githubusercontent.com/${source.repo}/${source.branch}/${source.path}`);
  if (!response.ok) return null;
  const data = await response.json();
  return usable(data) ? { data, from: 'raw' } : null;
}
function take(found) {
  // Never back to older prices: the copies can be behind. But GitHub's API gives the branch as it is now, so after an
  // answer from there the next one always counts, and a time in the future (SplitStream's PC had a wrong clock) never
  // blocks what comes after it.
  if (!found) return;
  if (local || !market || found.data.generated_at >= market.generated_at || (found.from === 'api' && marketFrom === 'api')
      || market.generated_at > nowSeconds() + 600) { market = found.data; marketFrom = found.from; }
}
async function load() {
  // The time in the address makes every check fetch the newest file (browsers and GitHub Pages cache files).
  const response = await get(`${DATA_URL}?t=${Date.now()}`);
  const real = Date.parse(response.headers.get('date') || '') / 1000;   // a cached answer can be 10 minutes behind: small differences don't count
  if (Number.isFinite(real)) clockOff = Math.abs(real - Date.now() / 1000) > 900 ? real - Date.now() / 1000 : 0;
  if (!response.ok) throw new Error(`${DATA_URL}: ${response.status}`);
  const data = await response.json();
  if (!usable(data)) throw new Error(`${DATA_URL} is not a market file`);
  return { data, from: 'pages' };
}
const SVG = 'http://www.w3.org/2000/svg';
function el(tag, attrs = {}, text = '') {
  const node = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  if (text) node.textContent = text;
  return node;
}
function chart(points, marks, width, height, small) {
  const svg = el('svg', { viewBox: `0 0 ${width} ${height}`, preserveAspectRatio: 'none', role: 'img', 'aria-label': 'Price graph' });
  if (!points.length) {
    if (!small) svg.append(el('text', { x: 20, y: height / 2, class: 'axis' }, 'Not enough price history yet.'));
    return svg;
  }
  const pad = small ? { l: 2, r: 2, t: 4, b: 4 } : { l: 64, r: 12, t: 12, b: 28 };
  // r193: only one moment so far (right after a chart reset): a flat line at that price over the whole width.
  const single = points[points.length - 1][0] - points[0][0] < 1;
  if (single) { const [at, price] = points[points.length - 1]; points = [[at - 60, price], [at, price]]; }
  const times = points.map((p) => p[0]), prices = points.map((p) => p[1]);
  const t0 = Math.min(...times), t1 = Math.max(...times);
  let low = Math.min(...prices), high = Math.max(...prices);
  if (high - low < 0.01) { low -= 1; high += 1; }
  const x = (t) => pad.l + (t1 === t0 ? 0 : (t - t0) / (t1 - t0)) * (width - pad.l - pad.r);
  const y = (v) => pad.t + (1 - (v - low) / (high - low)) * (height - pad.t - pad.b);
  const line = points.map((p) => `${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join(' ');
  const color = prices[prices.length - 1] >= prices[0] ? '#2bd67b' : '#ff5468';
  if (!small) {
    for (const v of [high, (high + low) / 2, low]) {
      svg.append(el('line', { x1: pad.l, x2: width - pad.r, y1: y(v), y2: y(v), class: 'grid' }));
      svg.append(el('text', { x: pad.l - 8, y: y(v) + 4, 'text-anchor': 'end', class: 'axis' }, v.toFixed(2)));
    }
    // long graphs show the year instead of the time; on the smallest phones there is only room for one of the two (r195)
    const label = t1 - t0 > 60 * 86400 ? whenDay : width >= 300 ? when
      : (t) => new Date(t * 1000).toLocaleString([], t1 - t0 > 2 * 86400 ? { month: 'short', day: 'numeric' } : { hour: 'numeric', minute: '2-digit' });
    if (!single) svg.append(el('text', { x: pad.l, y: height - 8, class: 'axis' }, label(t0)));
    svg.append(el('text', { x: width - pad.r, y: height - 8, 'text-anchor': 'end', class: 'axis' }, label(t1)));
  }
  svg.append(el('polygon', { points: `${pad.l},${height - pad.b} ${line} ${x(t1).toFixed(1)},${height - pad.b}`, fill: color, opacity: 0.14 }));
  svg.append(el('polyline', { points: line, fill: 'none', stroke: color, 'stroke-width': small ? 3 : 2.5, 'stroke-linejoin': 'round' }));
  if (!small) {
    for (const mark of (marks || []).filter((m) => m.at >= t0 && m.at <= t1).slice(-80)) {
      const near = points.reduce((best, p) => (Math.abs(p[0] - mark.at) < Math.abs(best[0] - mark.at) ? p : best), points[0]);
      const dot = el('circle', { cx: x(mark.at), cy: y(near[1]), r: 4.5, fill: mark.change >= 0 ? '#2bd67b' : '#ff5468', stroke: '#0d1016', 'stroke-width': 1.5 });
      dot.append(el('title', {}, `${when(mark.at)}: ${mark.text} (${pct(mark.change)})`));
      svg.append(dot);
    }
  }
  return svg;
}
function boardRows(target, entries) {
  target.replaceChildren(...(entries.length ? entries.map((row) => {
    const tr = document.createElement('tr');
    for (const [text, cls] of [[row.rank, ''], [row.name, ''], [row.shares, 'num'], [row.value_text, 'num']]) {
      const td = document.createElement('td'); td.textContent = String(text); if (cls) td.className = cls; tr.append(td);
    }
    return tr;
  }) : [(() => { const tr = document.createElement('tr'); const td = document.createElement('td'); td.colSpan = 4; td.textContent = 'Nobody yet.'; tr.append(td); return tr; })()]));
}
function historyFor(rangeDays) {
  // "month" has every point of the last 31 days; "all" is the whole history (every 6 hours, older than a year: daily).
  // Longer ranges use both: "all" for the older part, "month" for the end, so a new market has a detailed graph too.
  const month = market.history.month, recent = month.points || [];
  const older = (market.history.all.points || []).filter((p) => !recent.length || p[0] < recent[0][0]);
  // r193: always in time order. The times of the points are rounded to 0.1 s, so right after a chart reset "now" could be
  // just BEFORE the only point: the line went back in time and the filled area folded into an hourglass.
  const inOrder = (list) => list.filter((p) => Number.isFinite(p?.[0]) && Number.isFinite(p?.[1])).sort((a, b) => a[0] - b[0]);
  const every = inOrder([...older, ...recent]);
  const since = rangeDays ? market.generated_at - rangeDays * 86400 : 0;
  const points = every.filter((p) => p[0] >= since);
  // The price didn't change before the first point in this range: start the line at the edge with the price it had then.
  const earlier = every.filter((p) => p[0] < since);
  if (earlier.length) points.unshift([since, earlier[earlier.length - 1][1]]);
  const last = points[points.length - 1];
  if (month.now) points.push(last && month.now[0] < last[0] ? [last[0], month.now[1]] : month.now);
  const marks = (market.history.all.marks || []).filter((m) => m.at >= since);
  return { points, marks, short: rangeDays > 0 && !earlier.length && points.length > 1 };
}
let chartWidth = 0;
function render() {
  summary = market.summary;
  const change = Number(summary.change_today_pct) || 0;
  const cls = change > 0.0049 ? 'up' : change < -0.0049 ? 'down' : '';
  const arrow = change > 0.0049 ? '▲' : change < -0.0049 ? '▼' : '■';
  document.title = `${summary.ticker} ${money(summary.price)} · ${summary.name}`;
  if (ticker) {
    $('t-name').textContent = summary.ticker;
    $('t-price').textContent = money(summary.price);
    $('t-change').textContent = `${arrow} ${pct(change)}`;
    $('t-change').className = cls;
    $('t-spark').replaceChildren(chart(historyFor(1).points, [], 180, 44, true));
    $('t-tops').textContent = (market.boards.value || []).slice(0, 3).map((row) => `${row.rank}. ${row.name} ${row.value_text}`).join('   ');
    return;
  }
  $('name').textContent = `${summary.name} (${summary.ticker})`;
  $('price').textContent = money(summary.price);
  // r192: SplitStream was closed (also in the middle of a stream): don't call old prices "live" or "today".
  const old = isOld(), made = new Date(market.generated_at * 1000);
  const today = !old || made.toDateString() === new Date(nowSeconds() * 1000).toDateString();
  $('change').textContent = `${arrow} ${pct(change)} ${today ? 'today' : `on ${made.toLocaleDateString([], { month: 'short', day: 'numeric' })}`}` + (summary.change_stream_pct != null && !old ? ` · ${pct(summary.change_stream_pct)} this stream` : '');
  $('change').className = `change ${cls}`;
  $('sub').textContent = `${summary.live && !old ? 'Live now · ' : ''}Market ${!summary.market_open ? `closed: ${summary.market_why}` : old ? 'closed: no news from the stream' : 'open'} · ${summary.holders} holder(s) · ${summary.shares_out} ${summary.ticker} owned · fee ${summary.fee_pct}%` + (summary.started_at ? ` · ${runningFor(summary.started_at)}` : '');
  const range = historyFor(days);
  // r195: drawn as wide as it is shown. It was always 1000 wide and then squeezed: unreadable numbers on a phone.
  chartWidth = Math.max(240, $('chart').clientWidth || 1000);
  $('chart').replaceChildren(chart(range.points, range.marks, chartWidth, 280, false));
  $('range-note').hidden = !range.short;
  $('range-note').textContent = range.short ? `The graph starts ${whenDay(range.points[0][0])}, so this shows everything so far.` : '';
  boardRows($('board-value'), market.boards.value || []);
  boardRows($('board-shares'), market.boards.shares || []);
  const words = { buy: 'bought', sell: 'sold', claim: 'claimed' };
  $('trades').replaceChildren(...((market.trades || []).length ? market.trades.map((t) => {
    const line = document.createElement('div'); line.className = 'trade';
    const w = document.createElement('span'); w.className = 'when'; w.textContent = when(t.at);
    const text = document.createElement('span');
    text.textContent = `${t.name} ${words[t.side] || t.side} ${Math.abs(t.qty)} ${summary.ticker}` + (t.side === 'claim' ? '' : ` at ${money(t.price)}`) + (t.reversed ? ' (reversed)' : '');
    line.append(w, text);
    return line;
  }) : [Object.assign(document.createElement('div'), { textContent: 'No trades yet.' })]));
  const quiet = age() > 15 * 60;
  $('updated').textContent = `Updated ${ago(market.generated_at)}.` + (quiet ? ' The stream may be offline; prices update when it is back.' : '');
  $('updated').className = quiet ? 'stale' : '';
}
async function refresh() {
  const started = Date.now() / 1000;
  if (!local && started < nextCheck && nextCheck - started < 3700) return;   // on the web: when GitHub may be asked again
  if (busySince && started >= busySince && started - busySince < 45) return;   // r192: one at a time, or a slow old answer could replace a newer one
  busySince = started;
  nextCheck = started + (market ? 60 : 15);
  try {
    if (!market || !liveSource() || Date.now() / 1000 < liveMissingUntil) {
      const first = !market;
      pagesNext = started + 300;
      try { take(await load()); } catch (error) { if (!liveSource()) throw error; }
      if (first && market) render();   // something to look at while the newest data loads
    }
    const source = liveSource();
    if (source && Date.now() / 1000 >= liveMissingUntil) {
      let data = null;
      try { data = await loadLive(source); } catch { /* offline or blocked: the uploaded file below */ }
      if (data) take(data); else take(await load());
      if (data && age() > 900 && started >= pagesNext) {   // r192: the upload was turned off and the file is pushed by hand again
        pagesNext = started + 300;
        try { take(await load()); } catch { /* no such file: the branch is all there is */ }
      }
      const wait = apiNext - Date.now() / 1000;
      if (wait <= 120) nextCheck = apiNext;   // a longer wait: raw.githubusercontent.com every minute meanwhile
    }
    if (!market) throw new Error('no data yet');
    render();
  } catch (error) {
    if (market) { try { render(); } catch { /* the message below says it */ } }   // "Updated 5 min ago" keeps counting
    if (!ticker) $('sub').textContent = market ? `Couldn't get the newest prices (${error.message}). Trying again…` : `No market data yet (${error.message}). Trying again…`;
  } finally {
    busySince = 0;
  }
}
document.querySelectorAll('[data-days]').forEach((button) => {
  button.classList.toggle('active', Number(button.dataset.days) === days);
  button.addEventListener('click', () => {
    days = Number(button.dataset.days);
    try { localStorage.setItem('stocks.days', String(days)); } catch { /* private mode */ }
    document.querySelectorAll('[data-days]').forEach((b) => b.classList.toggle('active', b === button));
    if (market) render(); else refresh();
  });
});
$('find').addEventListener('click', () => {
  const wanted = $('who').value.trim().replace(/^@/, '').toLowerCase();
  if (!wanted || !market) return;
  const p = (market.players || []).find((row) => row.login === wanted.replace(/\s+/g, '') || String(row.name).toLowerCase() === wanted);
  if (!p) { $('who-out').textContent = `${$('who').value.trim()} has no ${summary?.ticker || 'stocks'} yet.`; return; }
  $('who-out').textContent = `${p.name}: ${p.shares} ${summary?.ticker || ''} + ${money(p.cash)} cash = ${money(p.value)} (#${p.value_rank} by value${p.shares_rank ? `, #${p.shares_rank} by stocks` : ''}) · claimed ${p.claimed}, bought ${p.bought}, sold ${p.sold}.`;
});
$('who').addEventListener('keydown', (event) => { if (event.key === 'Enter') $('find').click(); });
window.addEventListener('resize', () => { if (market && !ticker && Math.abs($('chart').clientWidth - chartWidth) > 1) render(); });
refresh();
// On this PC the file is live: check often (the OBS ticker every 5 s). On the website: refresh() waits until it is time.
setInterval(() => { if (!document.hidden) refresh(); }, local ? (ticker ? 5000 : 10000) : 5000);
// r191: coming back to the tab shows the newest prices straight away (loadLive keeps within GitHub's limit).
document.addEventListener('visibilitychange', () => { if (document.hidden) return; if (market) render(); refresh(); });
