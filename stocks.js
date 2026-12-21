// Dereklander Stock website (SplitStream r185): price graph, leaderboards, latest trades, and ?view=ticker for OBS.
// Static on purpose, so this folder can go on GitHub Pages as it is: everything comes from ONE file next to this
// page, data/market.json. SplitStream writes that file into its stocks-website/data/ folder (upload it to update the
// website), and on your own PC (http://127.0.0.1:8765/stocks/) it serves the same file live, so the OBS ticker is
// always current. Buying and selling here is a later addition: this page only shows the market.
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
  const minutes = Math.max(0, Math.round((Date.now() / 1000 - t) / 60));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} h ago` : when(t);
};
// "Running 1 year, 2 months, 3 days" since the market started (counted in calendar days, months and years).
function runningFor(startSeconds) {
  const start = new Date(startSeconds * 1000), now = new Date();
  let years = now.getFullYear() - start.getFullYear(), months = now.getMonth() - start.getMonth(), days = now.getDate() - start.getDate();
  if (days < 0) { months -= 1; days += new Date(now.getFullYear(), now.getMonth(), 0).getDate(); }
  if (months < 0) { years -= 1; months += 12; }
  if (years < 0) return 'Running since today';
  const parts = [[years, 'year'], [months, 'month'], [days, 'day']].filter(([n]) => n > 0).map(([n, word]) => `${n} ${word}${n === 1 ? '' : 's'}`);
  return parts.length ? `Running ${parts.join(', ')}` : 'Running since today';
}
async function load() {
  // The time in the address makes every check fetch the newest file (browsers and GitHub Pages cache files).
  const response = await fetch(`${DATA_URL}?t=${Date.now()}`, { cache: 'no-store' });
  if (!response.ok) throw new Error(`${DATA_URL}: ${response.status}`);
  const data = await response.json();
  if (!data || typeof data !== 'object' || !data.summary || !data.history) throw new Error(`${DATA_URL} is not a market file`);
  return data;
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
  if (points.length < 2) {
    if (!small) svg.append(el('text', { x: 20, y: height / 2, class: 'axis' }, 'Not enough price history yet.'));
    return svg;
  }
  const pad = small ? { l: 2, r: 2, t: 4, b: 4 } : { l: 64, r: 12, t: 12, b: 28 };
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
    const label = t1 - t0 > 60 * 86400 ? whenDay : when;   // long graphs show the year instead of the time
    svg.append(el('text', { x: pad.l, y: height - 8, class: 'axis' }, label(t0)));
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
  const every = [...older, ...recent];
  const since = rangeDays ? market.generated_at - rangeDays * 86400 : 0;
  const points = every.filter((p) => p[0] >= since);
  // The price didn't change before the first point in this range: start the line at the edge with the price it had then.
  const earlier = every.filter((p) => p[0] < since);
  if (earlier.length) points.unshift([since, earlier[earlier.length - 1][1]]);
  if (month.now) points.push(month.now);
  const marks = (market.history.all.marks || []).filter((m) => m.at >= since);
  return { points, marks, short: rangeDays > 0 && !earlier.length && points.length > 1 };
}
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
  $('change').textContent = `${arrow} ${pct(change)} today` + (summary.change_stream_pct != null ? ` · ${pct(summary.change_stream_pct)} this stream` : '');
  $('change').className = `change ${cls}`;
  $('sub').textContent = `${summary.live ? 'Live now · ' : ''}Market ${summary.market_open ? 'open' : `closed: ${summary.market_why}`} · ${summary.holders} holder(s) · ${summary.shares_out} ${summary.ticker} owned · fee ${summary.fee_pct}%` + (summary.started_at ? ` · ${runningFor(summary.started_at)}` : '');
  const range = historyFor(days);
  $('chart').replaceChildren(chart(range.points, range.marks, 1000, 280, false));
  $('range-note').hidden = !range.short;
  $('range-note').textContent = range.short ? `The market started ${whenDay(range.points[0][0])}, so this shows everything so far.` : '';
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
  const old = Date.now() / 1000 - market.generated_at > 15 * 60;
  $('updated').textContent = `Updated ${ago(market.generated_at)}.` + (old ? ' The stream may be offline; prices update when it is back.' : '');
  $('updated').className = old ? 'stale' : '';
}
async function refresh() {
  try {
    market = await load();
    render();
  } catch (error) {
    if (!ticker) $('sub').textContent = market ? `Couldn't get the newest prices (${error.message}). Trying again…` : `No market data yet (${error.message}). Trying again…`;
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
refresh();
// On this PC the file is live: check often (the OBS ticker every 5 s). On the website it changes when you upload it.
setInterval(() => { if (!document.hidden) refresh(); }, local ? (ticker ? 5000 : 10000) : 60000);
