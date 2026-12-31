import { compact, cost, costShort, el, redrawInPlace, segmented, share, shortDate, svg } from './ui.js';

const WIDTH = 334;
const HEIGHT = 210;
const LEFT = 52;
const BOTTOM = 20;
const TOP = 8;
const MAX_SERIES = 7;
const OTHER = '__other';

const view = { metric: 'tokens', group: 'tools', days: '30', selected: null };

function seriesOf(days, styles, index) {
  const totals = new Map();
  for (const day of days) {
    for (const [id, row] of Object.entries(day[view.group])) totals.set(id, (totals.get(id) || 0) + row[index]);
  }
  const ids = [...totals].filter(([, total]) => total > 0).sort((a, b) => b[1] - a[1]);
  const series = ids.slice(0, MAX_SERIES).map(([id, total]) => ({ id, total, ...styles[view.group][id] }));
  const rest = ids.slice(MAX_SERIES);
  if (rest.length) {
    series.push({ id: OTHER, ids: new Set(rest.map(([id]) => id)), name: `其他 ${rest.length} 個`, color: '#8090a6', total: rest.reduce((sum, [, total]) => sum + total, 0) });
  }
  return series;
}

function valueOf(day, series, index) {
  const rows = day[view.group];
  if (series.id !== OTHER) return rows[series.id]?.[index] || 0;
  return Object.entries(rows).reduce((sum, [id, row]) => sum + (series.ids.has(id) ? row[index] : 0), 0);
}

function chart(days, series, index, format, onPick) {
  const key = index ? 'cost' : 'tokens';
  const max = Math.max(...days.map((d) => d[key]), index ? 0.01 : 1);
  const plot = HEIGHT - BOTTOM - TOP;
  const slot = (WIDTH - LEFT) / days.length;
  const bar = Math.min(18, Math.max(1.6, slot * 0.7));
  const base = HEIGHT - BOTTOM;
  const root = svg('svg', { viewBox: `0 0 ${WIDTH} ${HEIGHT}`, class: 'chart', role: 'img', 'aria-label': `每日${index ? '成本' : ' tokens'}堆疊柱狀圖，詳細數字在下方每日明細` });

  for (let i = 0; i <= 4; i += 1) {
    const y = base - (plot * i) / 4;
    const text = svg('text', { x: LEFT - 6, y: y + 3.5, 'text-anchor': 'end' });
    text.textContent = i ? format((max * i) / 4) : '0';
    root.append(svg('line', { x1: LEFT, x2: WIDTH, y1: y, y2: y, class: i ? 'grid' : 'grid base' }), text);
  }

  const every = Math.ceil(days.length / 7);
  days.forEach((day, i) => {
    const x = LEFT + slot * i + (slot - bar) / 2;
    let y = base;
    const column = svg('g', { class: view.selected && view.selected !== day.date ? 'dim' : '' });
    for (const s of series) {
      const height = (valueOf(day, s, index) / max) * plot;
      if (height <= 0) continue;
      const gap = height > 3 && y < base ? 0.8 : 0;
      y -= height;
      column.append(svg('rect', { x, y, width: bar, height: Math.max(0.6, height - gap), rx: Math.min(2, bar / 4), fill: s.color }));
    }
    root.append(column);
    if (i % every === 0) {
      const text = svg('text', { x: x + bar / 2, y: HEIGHT - 5, 'text-anchor': 'middle' });
      text.textContent = shortDate(day.date);
      root.append(text);
    }
  });

  root.addEventListener('click', (event) => {
    const box = root.getBoundingClientRect();
    const x = ((event.clientX - box.left) / box.width) * WIDTH - LEFT;
    const day = days[Math.min(days.length - 1, Math.max(0, Math.floor(x / slot)))];
    onPick(view.selected === day.date ? null : day.date);
  });
  return root;
}

function dailyTable(days, styles) {
  const active = days.filter((d) => d.tokens > 0).reverse();
  const rows = active.map((day, i) => {
    const [id] = Object.entries(day.tools).sort((a, b) => b[1][0] - a[1][0])[0] || [];
    const tool = styles.tools[id];
    const before = active[i + 1]?.tokens;
    const change = before ? Math.round((day.tokens / before - 1) * 100) : null;
    return el('tr', { className: view.selected === day.date ? 'on' : '' },
      el('td', { textContent: shortDate(day.date) }),
      el('td', {}, tool ? [el('i', { className: 'swatch', style: { background: tool.color } }), tool.name] : ''),
      el('td', { textContent: compact(day.tokens) }),
      el('td', { textContent: cost(day.cost) }),
      el('td', { className: change > 0 ? 'up' : change < 0 ? 'down' : '', textContent: change === null ? '' : `${change > 0 ? '+' : ''}${change}%` }));
  });
  return el('section', { className: 'card' },
    el('div', { className: 'card-head' }, el('h2', { textContent: '每日明細' }), el('span', { className: 'aside', textContent: `${active.length}d` })),
    active.length ? el('div', { className: 'scroll-x' }, el('table', { className: 'daily' },
      el('thead', {}, el('tr', {}, ['日期', '主要工具', 'Tokens', '成本', '環比'].map((text) => el('th', { scope: 'col', textContent: text })))),
      el('tbody', {}, rows))) : el('p', { className: 'empty', textContent: '這段期間還沒有用量。' }));
}

export function renderTrends(root, data, tapped) {
  const redraw = () => renderTrends(root, data, 'chart');
  const set = (name) => (value) => { view[name] = value; redraw(); };
  const { styles } = data.trend;
  const days = data.trend.days.slice(-Number(view.days));
  if (view.selected && !days.some((d) => d.date === view.selected)) view.selected = null;
  const index = view.metric === 'cost' ? 1 : 0;
  const format = index ? costShort : compact;
  const series = seriesOf(days, styles, index);
  const picked = days.find((d) => d.date === view.selected);
  const scope = picked ? [picked] : days;
  const total = scope.reduce((sum, d) => sum + (index ? d.cost : d.tokens), 0);

  const period = segmented([['7', '7 天'], ['30', '30 天'], ['90', '90 天']], view.days, set('days'), '天數');
  period.classList.add('seg-wide');
  const table = dailyTable(days, styles);
  table.dataset.card = 'daily';
  const overall = el('section', { className: 'card' },
    el('div', { className: 'toggles' },
      segmented([['tokens', 'Tokens'], ['cost', '成本']], view.metric, set('metric'), '趨勢指標'),
      segmented([['tools', '依工具'], ['models', '依模型']], view.group, set('group'), '趨勢分組'),
      period),
    el('p', { className: 'picked' },
      el('span', { textContent: picked ? shortDate(picked.date) : `近 ${view.days} 天` }),
      el('strong', { textContent: index ? cost(total) : compact(total) })),
    chart(days, series, index, format, (date) => { view.selected = date; redraw(); }),
    el('ul', { className: 'series' }, series.map((s) => {
      const value = scope.reduce((sum, d) => sum + valueOf(d, s, index), 0);
      return el('li', {}, el('i', { className: 'swatch', style: { background: s.color } }),
        el('span', { textContent: s.name }), el('strong', { textContent: format(value) }), el('em', { textContent: share(value, total) }));
    })));
  overall.dataset.card = 'chart';
  redrawInPlace(root, [overall, table], tapped);
}
