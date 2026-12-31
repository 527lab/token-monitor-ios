import { dragLens } from './drag.js';
import { capture, play, slideLens } from './motion.js';

export function el(tag, props = {}, ...children) {
  const { style, ...rest } = props;
  const node = Object.assign(document.createElement(tag), rest);
  for (const [name, value] of Object.entries(style || {})) node.style.setProperty(name, value);
  node.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false));
  return node;
}

export function svg(tag, attrs = {}, ...children) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

export const icon = (name, className = '') =>
  el('span', { className: `icon ${name || className ? className : 'blank'}`, style: name ? { '--icon': `url(/icons/${name}.svg)` } : {}, ariaHidden: 'true' });

const lensAt = new Map();

// 換選項時整張卡片會重建，所以記住鏡片上次的位置，讓它從那裡滑過來。
export function segmented(options, value, onChange, label) {
  const index = Math.max(0, options.findIndex(([id]) => id === value));
  const lens = el('i', { className: 'seg-lens', ariaHidden: 'true' });
  const group = el('div', { className: 'seg', role: 'radiogroup', ariaLabel: label, style: { '--count': options.length, '--index': index } },
    lens,
    options.map(([id, text]) => {
      const button = el('button', { type: 'button', role: 'radio', textContent: text });
      button.dataset.value = id;
      return button;
    }));
  const choose = bindRadios(group, value, (next) => {
    group.style.setProperty('--index', options.findIndex(([id]) => id === next));
    onChange(next);
  });
  dragLens(group, lens, {
    pick(button, { position, shape }) {
      const next = options.findIndex(([id]) => id === button.dataset.value);
      lensAt.set(label, { index: next, from: position, at: performance.now(), shape });
      choose(button);
    }
  });
  const now = performance.now();
  const last = lensAt.get(label) || { index, from: index, at: 0 };
  const slide = last.index === index ? last : { index, from: last.index, at: now };
  lensAt.set(label, slide);
  // 滑到一半又重建（例如排行載入完成）時，從同一個進度接下去。
  if (slide.from !== index) queueMicrotask(() => slideLens(lens, slide.from, index, now - slide.at, slide.shape));
  return group;
}

export function bindRadios(group, value, onChange) {
  const buttons = [...group.querySelectorAll('[role=radio]')];
  const mark = (selected) => buttons.forEach((button) => {
    const on = button.dataset.value === selected;
    button.setAttribute('aria-checked', on);
    button.tabIndex = on ? 0 : -1;
  });
  const choose = (button) => {
    if (button.getAttribute('aria-checked') === 'true') return;
    mark(button.dataset.value);
    onChange(button.dataset.value);
  };
  buttons.forEach((button, i) => {
    button.addEventListener('click', () => choose(button));
    button.addEventListener('keydown', (event) => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
      if (!step) return;
      event.preventDefault();
      const next = buttons[(i + step + buttons.length) % buttons.length];
      next.focus();
      choose(next);
    });
  });
  mark(value);
  return choose;
}

export function card(title, head, ...body) {
  return el('section', { className: 'card' },
    title ? el('div', { className: 'card-head' }, el('h2', { textContent: title }), head) : null,
    ...body);
}

export const PARTS = [
  ['input', '輸入'], ['cacheRead', '快取讀取'], ['cacheWrite', '快取寫入'], ['output', '輸出'], ['unknown', '未分類']
];

export function hitRate(parts) {
  const cacheable = parts.input + parts.cacheRead;
  return cacheable > 0 ? `${Math.round((parts.cacheRead / cacheable) * 100)}%` : null;
}

export const STATES = { running: '執行中', waiting: '等待輸入', ended: '已完成', idle: '閒置' };

export const stateMark = (state) =>
  el('span', { className: `state ${state} ${state === 'ended' ? 'icon' : ''}`, role: 'img', ariaLabel: STATES[state] || STATES.idle });

const trimZeros = (text) => text.replace(/\.?0+$/, '');

export function compact(n) {
  const scale = (divisor, unit) => {
    const value = n / divisor;
    return `${trimZeros(value.toFixed(value < 10 ? 2 : 1))}${unit}`;
  };
  if (n >= 1e8) return scale(1e8, '億');
  if (n >= 1e4) return scale(1e4, '萬');
  return String(Math.round(n));
}

export const exact = (n) => Math.round(n).toLocaleString('en-US');

let rate = 31.5;
export function setRate(value) { if (value > 0) rate = value; }

export function cost(usd) {
  return `NT$${(usd * rate).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function costShort(usd) {
  const twd = usd * rate;
  return twd >= 1e4 ? `NT$${compact(twd)}` : `NT$${Math.round(twd).toLocaleString('en-US')}`;
}

// 會一路往上跳的數字，小數位數要照最終值決定，跳的時候寬度才不會變來變去。
export function costFull(usd, final = usd) {
  const digits = final * rate >= 100 ? 0 : 2;
  return `NT$${(usd * rate).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

export const share = (part, whole) => `${(whole > 0 ? (part / whole) * 100 : 0).toFixed(1)}%`;

export function duration(ms) {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
}

export function countdown(iso) {
  const ms = Date.parse(iso) - Date.now();
  if (!Number.isFinite(ms)) return '';
  if (ms <= 0) return '已重置';
  const minutes = Math.max(1, Math.round(ms / 60_000));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days) return hours ? `${days}d ${hours}h` : `${days}d`;
  if (hours) return minutes % 60 ? `${hours}h ${minutes % 60}m` : `${hours}h`;
  return `${minutes}m`;
}

export function ago(iso) {
  const minutes = Math.floor((Date.now() - Date.parse(iso)) / 60_000);
  if (minutes < 1) return '剛剛';
  if (minutes < 60) return `${minutes} 分鐘前`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours} 小時前` : `${Math.floor(hours / 24)} 天前`;
}

export const shortDate = (date) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;

// 重畫內容但讓使用者正在看的卡片留在原位；直接換掉整頁內容，iOS 會把捲動位置彈走。
export function redrawInPlace(root, cards, tapped) {
  const drawnBefore = capture(root);
  const headerBottom = document.querySelector('.bar').getBoundingClientRect().bottom;
  const before = [...root.children].map((card) => ({ id: card.dataset.card, rect: card.getBoundingClientRect() }));
  // 以按下按鈕的那張卡片為準；沒有的話，選標題還在畫面上半部的，再來才是佔最多的。它在新內容裡不存在時，依序找下一張。
  const tabsTop = document.querySelector('.tabs').getBoundingClientRect().top;
  const shown = before.map(({ rect }) => Math.min(rect.bottom, tabsTop) - Math.max(rect.top, headerBottom));
  const pressed = before.findIndex(({ id }) => id === tapped);
  const titled = before.findIndex(({ rect }) => rect.top >= headerBottom - 12 && rect.top < innerHeight / 2);
  const main = Math.max(0, pressed >= 0 ? pressed : titled >= 0 ? titled : shown.indexOf(Math.max(...shown)));
  const candidates = [...before.slice(main), ...before.slice(0, main).reverse()];

  // 先留足空間，換內容和調整位置時才不會被頁尾卡住。
  root.style.minHeight = `${root.offsetHeight + innerHeight}px`;
  // 沒變的卡片原地留著，少一次排版與重繪。
  for (const child of [...root.children]) if (!cards.includes(child)) child.remove();
  cards.forEach((card, i) => { if (root.children[i] !== card) root.insertBefore(card, root.children[i] || null); });

  const anchor = scrollY > 0 && candidates.find(({ id }) => cards.some((card) => card.dataset.card === id));
  if (anchor) {
    const shift = cards.find((card) => card.dataset.card === anchor.id).getBoundingClientRect().top - anchor.rect.top;
    if (Math.abs(shift) >= 1) scrollBy({ top: shift, behavior: 'instant' });
  }

  // 新內容較短時補足高度，否則頁面變短會把畫面往下拉。
  const height = cards.length ? cards.at(-1).getBoundingClientRect().bottom - root.getBoundingClientRect().top : 0;
  const rest = document.documentElement.scrollHeight - root.offsetHeight;
  const needed = scrollY + innerHeight - rest;
  root.style.minHeight = needed > height + 1 ? `${needed}px` : '';
  play(root, drawnBefore, anchor?.id);
}
