import { ago, compact, cost, el, hitRate, icon, PARTS, segmented, share, stateMark, STATES } from './ui.js';

const MAX_MODELS = 8;
const FIRST_ROWS = 8;
const SLIDE_LIMIT_MS = 900;

const $ = (id) => document.getElementById(id);
const dialog = $('sheet');
const slider = $('sheet-slide');
const panel = $('sheet-panel');
const body = $('sheet-body');
const cover = document.documentElement.dataset;
const still = matchMedia('(prefers-reduced-motion: reduce)');

let stack = [];
let source = null;
let axis = 'tools';
let phase = 'closed';
let touching = false;
let limit = 0;
let stale = false;

export function usage(tokens, usd, meta, price = cost) {
  const formatted = price(usd);
  const symbol = formatted.startsWith('NT$') ? 'NT$' : formatted.startsWith('<$') ? '<$' : '$';
  const amount = formatted.slice(symbol.length);
  const facts = meta.filter(([, value]) => value !== null && value !== undefined && value !== '');
  return el('section', { className: 'usage' },
    el('dl', { className: 'usage-totals' },
      el('div', {}, el('dt', { textContent: 'Tokens' }), el('dd', { textContent: compact(tokens) })),
      el('div', {}, el('dt', { textContent: '花費' }), el('dd', {}, el('small', { textContent: symbol }), amount))),
    facts.length ? el('dl', { className: 'usage-meta' }, facts.map(([label, value]) =>
      el('div', {}, el('dt', { textContent: label }), el('dd', { textContent: value })))) : null);
}

export const section = (title, side, ...content) =>
  el('section', {}, el('div', { className: 'sheet-section' }, el('h3', { textContent: title }), side), ...content);

export function composition(parts, total) {
  const rows = parts ? PARTS.filter(([key]) => parts[key] > 0) : [];
  if (!rows.length || (rows.length === 1 && rows[0][0] === 'unknown')) return null;
  return section('Token 構成', null,
    el('div', { className: 'ribbon', ariaHidden: 'true' },
      rows.map(([key]) => el('i', { className: `dot ${key}`, style: { 'flex-grow': parts[key] } }))),
    el('ul', { className: 'parts' }, rows.map(([key, label]) => el('li', {},
      el('i', { className: `dot ${key}` }), el('span', { textContent: label }),
      el('strong', { textContent: compact(parts[key]) }), el('em', { textContent: share(parts[key], total) })))));
}

export function breakdown(title, rows, total, side) {
  if (!rows?.length || !(total > 0)) return null;
  return section(title, side, rows.slice(0, MAX_MODELS).map((row) =>
    el('div', { className: 'attr' },
      icon(row.icon), el('span', { className: 'attr-name', textContent: row.name }),
      el('strong', { textContent: compact(row.tokens) }), el('span', { className: 'attr-share', textContent: share(row.tokens, total) }),
      el('span', { className: 'track' }, el('i', { style: { width: `${Math.min(1, row.tokens / total) * 100}%`, background: row.color } })))));
}

export function sessionList(sessions, onPick) {
  const list = el('ul', { className: 'sessions' }, sessions.map((s) => el('li', {},
    el('button', { type: 'button', onclick: () => onPick(s) },
      icon(s.icon), stateMark(s.state),
      el('span', { className: 'session-text' },
        el('b', { textContent: s.title }),
        el('span', { textContent: [s.project !== s.title && s.project, s.model].filter(Boolean).join(' · ') })),
      el('span', { className: 'session-value' }, el('strong', { textContent: compact(s.tokens) }), el('span', { textContent: cost(s.cost) }))))));
  sessions.forEach((s, i) => { list.children[i].dataset.key = s.id; });
  return list;
}

const push = (entry) => { stack.push(entry); redraw(); };

const VIEWS = {
  device({ range, device }) {
    const workspaces = (range.workspaces || []).map((w) =>
      el('li', {}, el('button', { type: 'button', onclick: () => push({ kind: 'workspace', id: w.name }) },
        icon('project-row'), el('b', { textContent: w.name }),
        el('span', { className: 'session-value' }, el('strong', { textContent: compact(w.tokens) }), el('span', { textContent: cost(w.cost) })))));
    return {
      icon: 'device', title: device.name, subtitle: device.offline ? '電腦離線' : `${ago(device.receivedAt)}回報`,
      content: [
        usage(range.tokens, range.cost, [['會話', range.sessionCount || null], ['執行中', range.sessionCount ? range.running : null], ['快取命中率', hitRate(range.parts)]]),
        composition(range.parts, range.tokens),
        breakdown('依工具', range.tools, range.tokens),
        workspaces.length ? section('工作區', null, el('ul', { className: 'sessions plain' }, workspaces)) : null
      ]
    };
  },

  workspace({ range }, { id }) {
    const w = range.workspaces?.find(({ name }) => name === id);
    if (!w) return null;
    const total = range.workspaces.reduce((sum, { tokens }) => sum + tokens, 0);
    const sessions = (range.sessions || []).filter(({ project }) => project === id);
    const switcher = segmented([['tools', '依工具'], ['models', '依模型']], axis, (value) => { axis = value; redraw(); }, '歸因分析');
    switcher.classList.add('seg-small');
    return {
      icon: 'project-row', title: w.name, subtitle: '工作區',
      content: [
        usage(w.tokens, w.cost, [['Token 佔比', share(w.tokens, total)], ['快取命中率', w.parts && hitRate(w.parts)]]),
        composition(w.parts, w.tokens),
        breakdown('歸因分析', w[axis].length ? w[axis] : w.tools, w.tokens, w.models.length ? switcher : null),
        sessions.length ? section('會話', null, sessionList(phase === 'open' ? sessions : sessions.slice(0, FIRST_ROWS), (s) => push({ kind: 'session', id: s.id }))) : null
      ]
    };
  },

  tool({ range }, { id }) {
    const tool = range.tools.find(({ name }) => name === id);
    if (!tool) return null;
    return {
      icon: tool.icon, title: tool.name, subtitle: '工具',
      content: [usage(tool.tokens, tool.cost, [['Token 佔比', share(tool.tokens, range.tokens)]])]
    };
  },

  session({ range, device }, { id }) {
    const s = range.sessions?.find((session) => session.id === id);
    if (!s) return null;
    return {
      icon: s.icon, title: s.title, subtitle: [s.tool, s.project !== s.title && s.project, device.name].filter(Boolean).join(' · '),
      content: [
        usage(s.tokens, s.cost, [['狀態', STATES[s.state] || STATES.idle], ['最近使用', s.lastUsedAt && ago(s.lastUsedAt)], ['訊息數', s.messages || null], ['上下文', s.context && `${s.context}%`]]),
        composition(s.parts, s.tokens),
        s.model ? section('模型', null, el('p', { className: 'fact', textContent: [s.model, s.effort].filter(Boolean).join(' · ') })) : null
      ]
    };
  }
};

function draw() {
  const entry = stack.at(-1);
  const view = entry.view ? entry.view() : VIEWS[entry.kind](source, entry);
  if (!view) return;
  stale = false;
  const changed = body.dataset.entry !== `${entry.kind}:${entry.id}`;
  body.dataset.entry = `${entry.kind}:${entry.id}`;
  body.dataset.kind = entry.kind;
  $('sheet-back').hidden = stack.length < 2;
  $('sheet-icon').hidden = stack.length > 1 || Boolean(view.avatar);
  $('sheet-avatar').hidden = !view.avatar;
  if (view.avatar && $('sheet-avatar').getAttribute('src') !== view.avatar) $('sheet-avatar').src = view.avatar;
  $('sheet-icon').style.setProperty('--icon', `url(/icons/${view.icon}.svg)`);
  $('sheet-title').textContent = view.title;
  $('sheet-subtitle').textContent = view.subtitle;
  $('sheet-action').replaceChildren(...(view.action ? [view.action] : []));
  body.replaceChildren(...view.content.filter(Boolean));
  if (changed) body.scrollTop = 0;
}

const top = () => slider.scrollHeight - slider.clientHeight;

function slideTo(position, then) {
  slider.scrollTo({ top: position, behavior: still.matches ? 'auto' : 'smooth' });
  clearTimeout(limit);
  limit = setTimeout(then, still.matches ? 0 : SLIDE_LIMIT_MS);
}

// 滑動期間只畫第一屏；其餘清單、停住背景、鎖住捲動，都等面板停好再做，才不會和滑動搶時間。
function settle() {
  if (phase !== 'opening' || touching) return;
  clearTimeout(limit);
  phase = 'open';
  cover.covered = 'still';
  draw();
  slider.scrollTop = top();
  dialog.classList.add('snap');
}

function finish() {
  clearTimeout(limit);
  phase = 'closed';
  dialog.classList.remove('shown', 'snap');
  dialog.close();
  delete cover.covered;
}

export function openSheet(entry) {
  if (phase !== 'closed') return;
  stack = [entry];
  phase = 'opening';
  draw();
  // 焦點落在還沒滑進來的面板裡，iPhone 會為了顯示它把整塊往上捲。
  // 先讓面板不能取得焦點，焦點就會落在鋪滿畫面的外框上。
  panel.inert = true;
  dialog.showModal();
  panel.inert = false;
  slider.scrollTop = 0;
  cover.covered = '';
  // 等第一格真的畫出來再滑，否則會一邊畫內容一邊滑。
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (phase !== 'opening') return;
    dialog.classList.add('shown');
    slideTo(top(), settle);
  }));
}

// 面板開著時，資料更新就地換成新數字。
export function refreshSheet(range, device) {
  source = { range, device };
  updateSheet();
}

// 滑動中或手指還按著時先記下來，停好再畫。
export function updateSheet(entry = stack.at(-1)) {
  if (phase === 'closed' || phase === 'closing' || entry !== stack.at(-1)) return;
  if (phase === 'open' && !touching) redraw();
  else stale = true;
}

function redraw() {
  draw();
  slider.scrollTop = top();
}

function close() {
  if (phase === 'closed' || phase === 'closing') return;
  phase = 'closing';
  dialog.classList.remove('shown', 'snap');
  slideTo(0, finish);
}

slider.addEventListener('scroll', () => {
  const at = slider.scrollTop;
  if (phase === 'opening' && at >= top() - 1) settle();
  else if (phase === 'open') {
    dialog.classList.toggle('shown', at > top() / 2);
    if (at <= 1 && !touching) finish();
  } else if (phase === 'closing' && at <= 1) finish();
}, { passive: true });

slider.addEventListener('touchstart', () => { touching = true; }, { passive: true });
for (const type of ['touchend', 'touchcancel']) {
  slider.addEventListener(type, (event) => {
    touching = event.touches.length > 0;
    if (touching) return;
    if (phase === 'opening') slideTo(top(), settle);
    else if (phase === 'open' && slider.scrollTop <= 1) finish();
    else if (stale) redraw();
  }, { passive: true });
}

$('sheet-close').addEventListener('click', close);
$('sheet-back').addEventListener('click', () => { stack.pop(); redraw(); });
slider.firstElementChild.addEventListener('click', close);
dialog.addEventListener('cancel', (event) => { event.preventDefault(); close(); });
