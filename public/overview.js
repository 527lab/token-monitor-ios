import { moveOf, moving, still } from './motion.js';
import { openSheet, refreshSheet, sessionList } from './sheet.js';
import { ago, card, compact, cost, costShort, countdown, duration, el, exact, hitRate, icon, PARTS, redrawInPlace, segmented, share, svg } from './ui.js';

const MAX_TARGETS = 4;
const ROW_GAP = 34;
const PULSE_MS = 3600;
// 一輪裡有多少時間在移動，其餘是間隔
const TRAVEL = .84;
const FADE_PX = 4.5;
const PULSE_PIECES = 6;
const PULSE_GAP = 3.8;
const SESSION_PREVIEW = 6;

const view = { allSessions: false, metric: 'tokens', group: 'all' };

function hero(range, device) {
  const { parts } = range;
  const hit = hitRate(parts);
  const total = el('span', { className: 'figure-exact', textContent: compact(range.tokens) });
  total.dataset.count = range.tokens;
  return card(null, null,
    el('div', { className: 'eyebrow' },
      el('span', { textContent: 'TOTAL TOKENS' }),
      el('span', { className: `fresh ${device.offline ? 'offline' : ''}`, textContent: device.offline ? '電腦離線' : `${ago(device.receivedAt)}回報` })),
    el('p', { className: 'figure' }, total),
    el('div', { className: 'hero-row' },
      el('span', { className: 'hero-cost', textContent: cost(range.cost) }),
      el('dl', { className: 'hero-side' },
        el('div', {}, el('dt', {}, icon('message'), '訊息數'), el('dd', { textContent: exact(range.messages) })),
        el('div', {}, el('dt', {}, icon('clock'), '活躍時間'), el('dd', { textContent: duration(range.activeMs) })))),
    el('div', { className: 'ribbon', ariaHidden: 'true' },
      range.tools.map((tool) => el('i', { style: { 'flex-grow': Math.max(tool.tokens, 1), background: tool.color } }))),
    el('ul', { className: 'legend' },
      PARTS.filter(([key]) => key !== 'unknown' || parts.unknown > 0).map(([key, label]) =>
        el('li', {}, el('i', { className: `dot ${key}` }), label, el('strong', { textContent: compact(parts[key]) }))),
      hit ? el('li', { className: 'hit' }, icon('zap'), '快取命中率', el('strong', { textContent: hit })) : null));
}

function node({ key, mark, title, value, sub, amount, color, fill, onclick }) {
  const target = el('button', { type: 'button', className: 'node', onclick },
    el('span', { className: 'node-top' }, mark, el('b', { textContent: title }), el('strong', { textContent: value })),
    el('span', { className: 'node-sub' }, sub, el('span', { textContent: amount })),
    el('span', { className: 'mini' }, bar(fill, color)));
  Object.assign(target.dataset, { key, color });
  return target;
}

function bar(fill, color) {
  const fillBar = el('i', { style: { width: `${fill * 100}%`, background: color } });
  fillBar.dataset.bar = '';
  return fillBar;
}

// 連線取樣成關鍵影格：直的地方少取，彎的地方多取，誤差壓在 0.2px 內。
function trace(beam) {
  const length = beam.getTotalLength();
  const at = (d) => beam.getPointAtLength(d);
  const stops = [0, FADE_PX];
  const split = (from, to) => {
    const [p, q, m] = [at(from), at(to), at((from + to) / 2)];
    const bend = Math.hypot(m.x - (p.x + q.x) / 2, m.y - (p.y + q.y) / 2);
    if (to - from > 3 && (bend > .2 || to - from > 60)) { split(from, (from + to) / 2); split((from + to) / 2, to); } else stops.push(to);
  };
  split(FADE_PX, length - FADE_PX);
  stops.push(length);
  const frames = stops.map((d) => {
    const [a, p, b] = [at(Math.max(0, d - 1)), at(d), at(Math.min(length, d + 1))];
    return {
      transform: `translate(${p.x.toFixed(2)}px, ${p.y.toFixed(2)}px) rotate(${Math.atan2(b.y - a.y, b.x - a.x).toFixed(3)}rad) scaleX(${Math.min(1, d / FADE_PX)})`,
      opacity: d === 0 || d === length ? 0 : 1,
      offset: (d / length) * TRAVEL
    };
  });
  return { length, frames: [...frames, { ...frames.at(-1), offset: 1 }] };
}

// 光點由幾小段組成，各自沿線走、依序落後一點，彎的地方尾巴才會貼著線；一整條直的尾巴會翹出去。
// 位移交給 GPU 播放，用 SVG 虛線做的話，瀏覽器每一幀都要重畫整塊。
function runPulse(flow, beam, color) {
  const { length, frames } = trace(beam);
  const lag = (PULSE_GAP / length) * TRAVEL * PULSE_MS;
  for (let i = 0; i < PULSE_PIECES; i += 1) {
    const strength = Math.round(100 * (1 - i / PULSE_PIECES) ** 1.4);
    const piece = el('i', { className: 'pulse', ariaHidden: 'true', style: { background: `color-mix(in srgb, ${color} ${strength}%, transparent)` } });
    flow.append(piece);
    // 用時鐘對齊相位，重畫時光點不會跳回起點。
    piece.animate(frames, { duration: PULSE_MS, iterations: Infinity }).currentTime = PULSE_MS + (Date.now() % PULSE_MS) - i * lag;
  }
}

function connect(flow) {
  const [device, ...targets] = flow.querySelectorAll('.node');
  const groups = targets.map((target) => svg('g', {}, svg('path', { class: 'beam', stroke: target.dataset.color }), svg('circle', { r: 2.5, class: 'port' })));
  const source = svg('circle', { r: 2.5, class: 'port' });
  flow.querySelector('svg').replaceChildren(...groups, source);

  // 終點只量一次，滑動期間的位置由 moveOf 算。
  let from;
  let ends = [];
  const measure = () => {
    const box = flow.getBoundingClientRect();
    const at = (node) => {
      const [rect, move] = [node.getBoundingClientRect(), moveOf(node)];
      return { x: rect.left + rect.width / 2 - box.left - move.x, top: rect.top - box.top - move.y, bottom: rect.bottom - box.top - move.y };
    };
    from = at(device);
    ends = targets.map(at);
  };
  const layout = () => {
    const [x1, y1] = [from.x, from.bottom];
    targets.forEach((target, i) => {
      const move = moveOf(target);
      const [x2, y2] = [ends[i].x + move.x, ends[i].top + move.y];
      // 第二排的連線先沿中間空隙往下，才不會穿過第一排的卡片。
      const turn = Math.max(y1, y2 - ROW_GAP);
      const middle = (turn + y2) / 2;
      const [beam, port] = groups[i].children;
      beam.setAttribute('d', `M${x1},${y1} V${turn} C${x1},${middle} ${x2},${middle} ${x2},${y2}`);
      port.setAttribute('cx', x2);
      port.setAttribute('cy', y2);
      groups[i].style.opacity = move.opacity;
    });
    source.setAttribute('cx', x1);
    source.setAttribute('cy', y1);
  };
  const pulses = () => {
    flow.querySelectorAll('.pulse').forEach((light) => light.remove());
    if (!still()) groups.forEach((group, i) => runPulse(flow, group.firstChild, targets[i].dataset.color));
  };

  // 卡片滑動期間，連線每一幀重新對齊兩端；停下來才放光點。
  let following = 0;
  const follow = () => {
    following = 0;
    if (!flow.isConnected || !flow.offsetWidth) return;
    if (moving(flow)) {
      layout();
      following = requestAnimationFrame(follow);
      return;
    }
    measure();
    layout();
    pulses();
  };
  new ResizeObserver(() => {
    if (following || !flow.offsetWidth) return;
    measure();
    follow();
  }).observe(flow);
}

function flowCard(range, device) {
  if (!range.tokens) return card('即時流向', null, el('p', { className: 'empty', textContent: '這段期間沒有用量。' }));
  // 電腦還沒上傳這段期間的工作區時，先用工具當終點。
  const kind = range.workspaces?.length ? 'workspace' : 'tool';
  const all = kind === 'workspace' ? range.workspaces : range.tools;
  const shown = all.slice(0, MAX_TARGETS);
  const max = shown[0].tokens || 1;
  const targets = shown.map((item) => node({
    key: `${kind}:${item.name}`,
    mark: icon(kind === 'workspace' ? 'project-row' : item.icon), title: item.name, value: compact(item.tokens), amount: cost(item.cost),
    sub: kind === 'workspace' ? el('span', { className: 'marks' }, item.tools.slice(0, 4).map((tool) => icon(tool.icon))) : share(item.tokens, range.tokens),
    color: (kind === 'workspace' ? item.tools[0]?.color : item.color) || '#6ab4f0', fill: item.tokens / max,
    onclick: () => openSheet({ kind, id: item.name })
  }));
  const unit = kind === 'workspace' ? '個工作區' : '種工具';
  const flow = el('div', { className: 'flow' },
    svg('svg', { 'aria-hidden': 'true' }),
    el('div', { className: 'flow-device' }, node({
      key: 'device', mark: icon('device'), title: device.name, value: compact(range.tokens), amount: cost(range.cost),
      sub: `${all.length} ${unit}`, color: '#6c7078', fill: 1,
      onclick: () => openSheet({ kind: 'device' })
    })),
    el('div', { className: `flow-grid ${shown.length === 1 ? 'single' : ''}` }, targets));
  connect(flow);
  const rest = all.length - shown.length;
  const more = rest > 0
    ? el('button', { type: 'button', className: 'more', textContent: `另外 ${rest} ${unit}`, onclick: () => openSheet({ kind: 'device' }) })
    : null;
  if (more) more.dataset.key = 'more';
  return card('即時流向', null, flow, more);
}

const PERIODS = { session: 'Session', daily: 'Daily', weekly: 'Weekly', billing: 'Billing' };
const GENERIC = new Set(['', 'session', '5-hour', '5h', 'daily', 'weekly', 'monthly', 'billing']);

function windowLabel(w, provider) {
  if (provider.id === 'antigravity') return w.label.replace(/\bweekly$/i, 'Weekly') || PERIODS[w.kind];
  if (w.kind === 'billing' && w.label) return w.label;
  const shared = provider.windows.some((other) => other !== w && other.kind === w.kind);
  return !GENERIC.has(w.label.toLowerCase()) && shared ? `${w.label} ${PERIODS[w.kind]}` : PERIODS[w.kind];
}

function balance(w) {
  const amount = w.amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (w.currency === 'CREDITS') return amount;
  return { USD: '$', CNY: '¥' }[w.currency || 'USD'] ? `${{ USD: '$', CNY: '¥' }[w.currency || 'USD']}${amount}` : `${w.currency} ${amount}`;
}

function quotaRow(w, provider) {
  const isMoney = Boolean(w.metric) && Number.isFinite(w.amount);
  if (w.left === null && !isMoney) return null;
  const reset = w.resetsAt ? countdown(w.resetsAt) : '';
  const left = reset === '已重置' ? 100 : w.left;
  const level = left === null ? '' : left <= 0 ? 'exhausted' : left < 20 ? 'low' : left >= 100 ? 'untouched' : '';
  return el('div', { className: `quota ${level} ${reset ? '' : 'no-reset'}`, style: { '--brand': provider.color } },
    el('span', { className: 'quota-label', textContent: windowLabel(w, provider) }),
    reset ? el('span', { className: 'quota-reset', textContent: reset }) : null,
    el('span', { className: 'track' }, left > 0 ? el('i', { style: { width: `${left}%` } }) : null),
    el('span', { className: 'quota-value', textContent: isMoney ? balance(w) : `${Math.round(left)}%` }));
}

const PROBLEMS = {
  unauthorized: '需要在電腦上重新登入',
  rateLimited: '查詢次數過多，稍後會恢復',
  sourceRateLimited: '服務方暫時限制查詢，稍後會恢復',
  unavailable: '暫時讀不到'
};

function quotaCard(limits) {
  if (!limits.length) return card('額度', null, el('p', { className: 'empty', textContent: '還沒有額度資料。到電腦上 Token Monitor 的「設定 → AI 工具額度」啟用。' }));
  return card('額度', el('span', { className: 'aside', textContent: '剩餘' }), ...limits.map((provider) => {
    const rows = provider.windows.map((w) => quotaRow(w, provider)).filter(Boolean);
    const problem = provider.status === 'ok' ? (rows.length ? '' : '沒有額度資料') : PROBLEMS[provider.status] || '讀取失敗，請看電腦上的訊息';
    return el('div', { className: 'provider' },
      el('h3', {}, icon(provider.icon), provider.name, el('small', { textContent: [provider.plan, provider.account].filter(Boolean).join(' · ') })),
      problem ? el('p', { className: 'problem', textContent: problem }) : null, rows);
  }));
}

function statStrip(summary) {
  const stats = [
    [compact(summary.tokens), '總 Token'], [costShort(summary.cost), '總花費'],
    [summary.activeDays, '活躍天數'], [summary.streak, '連續天數'],
    [duration(summary.activeMs), '活躍時間'], [compact(summary.peak), '峰值單日'],
    [exact(summary.messages), '訊息數'], [summary.model || '無', '常用模型']
  ];
  return el('dl', { className: 'card strip' }, stats.map(([value, label]) =>
    el('div', {}, el('dt', { textContent: label }), el('dd', { textContent: value, title: String(value), className: String(value).length > 9 ? 'long' : '' }))));
}

function sessionCard(range, redraw) {
  if (!range.sessions?.length) return null;
  const rows = view.allSessions ? range.sessions : range.sessions.slice(0, SESSION_PREVIEW);
  const more = range.sessions.length > SESSION_PREVIEW
    ? el('button', { type: 'button', className: 'more', textContent: view.allSessions ? '收合' : `顯示最近 ${range.sessions.length} 個`, onclick: () => { view.allSessions = !view.allSessions; redraw(); } })
    : null;
  return card('會話', el('span', { className: 'aside start', textContent: range.sessionCount }),
    sessionList(rows, (s) => openSheet({ kind: 'session', id: s.id })),
    more);
}

function attribution(range, redraw) {
  const metric = view.metric;
  const group = (title, source) => {
    const rows = [...source].sort((a, b) => b[metric] - a[metric]);
    const total = rows.reduce((sum, row) => sum + row[metric], 0);
    return el('div', { className: 'group' }, el('h3', { textContent: title }), rows.map((row) => {
      const line = el('div', { className: 'attr' },
        icon(row.icon), el('span', { className: 'attr-name', textContent: row.name }),
        el('strong', { textContent: metric === 'tokens' ? compact(row.tokens) : cost(row.cost) }),
        el('span', { className: 'attr-share', textContent: share(row[metric], total) }),
        el('span', { className: 'track' }, bar(total ? row[metric] / total : 0, row.color)));
      line.dataset.key = `${title}:${row.name}`;
      return line;
    }));
  };
  const toggles = el('div', { className: 'toggles' },
    segmented([['tokens', 'Tokens'], ['cost', '成本']], metric, (value) => { view.metric = value; redraw(); }, '指標'),
    segmented([['all', '全部'], ['tools', '工具'], ['models', '模型']], view.group, (value) => { view.group = value; redraw(); }, '分組'));
  if (!range.tools.length) return card('歸因分析', null, el('p', { className: 'empty', textContent: '這段期間還沒有用量。' }));
  return card('歸因分析', null, toggles,
    view.group !== 'models' ? group('依工具', range.tools) : null,
    view.group !== 'tools' ? group('依模型', range.models) : null);
}

function hostBreakdownCard(breakdown, note) {
  if (!breakdown || !(breakdown.tokens > 0 || breakdown.cost > 0)) return null;
  const rows = breakdown.hosts.map((host) => el('div', { className: 'group host-group' },
    el('h3', { textContent: host.name }),
    el('div', { className: 'attr' },
      icon('device'), el('span', { className: 'attr-name', textContent: '本地模型 Token' }),
      el('strong', { textContent: compact(host.tokens) }),
      el('span', { className: 'attr-share', textContent: share(host.tokens, breakdown.tokens) }),
      el('span', { className: 'track' }, bar(breakdown.tokens ? host.tokens / breakdown.tokens : 0, host.color))),
    host.models.map((model) => el('div', { className: 'attr' },
      icon(model.icon), el('span', { className: 'attr-name', textContent: model.name }),
      el('strong', { textContent: compact(model.tokens) }),
      el('span', { className: 'attr-share', textContent: share(model.tokens, host.tokens) }),
      el('span', { className: 'track' }, bar(host.tokens ? model.tokens / host.tokens : 0, model.color || host.color))))));
  return card('本地模型（依提供主機）', null,
    note ? el('p', { className: 'host-note', textContent: note }) : null,
    rows);
}

const kept = new Map();
function unlessSame(id, input, make) {
  const signature = JSON.stringify(input);
  if (kept.get(id)?.signature !== signature) kept.set(id, { signature, node: make() });
  return kept.get(id).node;
}

// 沒變的卡片會留著，它的按鈕要用最新的資料重畫，不能用建立當時的。
let latest = null;
const redraw = (id) => () => renderOverview(...latest, id);

export function renderOverview(root, data, rangeName, tapped) {
  latest = [root, data, rangeName];
  const { device, limits, summary, usdToTwd } = data;
  const currency = data.display?.currency || 'USD';
  const range = data.ranges[rangeName];
  const minute = Math.floor(Date.now() / 60_000);
  const { sessions, workspaces, ...totals } = range;
  const cards = {
    hero: unlessSame('hero', [totals, device.offline, ago(device.receivedAt), usdToTwd, currency], () => hero(range, device)),
    flow: unlessSame('flow', [workspaces, range.tools, range.tokens, range.cost, device.name, usdToTwd, currency], () => flowCard(range, device)),
    quota: unlessSame('quota', [limits, minute], () => quotaCard(limits)),
    stats: unlessSame('stats', [summary, usdToTwd, currency], () => statStrip(summary)),
    sessions: unlessSame('sessions', [sessions, range.sessionCount, view.allSessions, usdToTwd, currency], () => sessionCard(range, redraw('sessions'))),
    attribution: unlessSame('attribution', [range.tools, range.models, view.metric, view.group, usdToTwd, currency], () => attribution(range, redraw('attribution'))),
    hostBreakdown: unlessSame('hostBreakdown', [range.hostBreakdown, data.hostBreakdownNote], () => hostBreakdownCard(range.hostBreakdown, data.hostBreakdownNote))
  };
  for (const [id, node] of Object.entries(cards)) if (node) node.dataset.card = id;
  redrawInPlace(root, Object.values(cards).filter(Boolean), tapped);
  refreshSheet(range, device);
}
