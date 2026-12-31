// 時間與曲線取自電腦版的 topologyMotion.js 與 dashboard.js。
// 除了工作區方框換寬度，其餘只動 transform 與 opacity，交給 GPU 合成，iPhone 才不會掉格。
const GLIDE = { duration: 360, easing: 'cubic-bezier(.4, 0, .2, 1)' };
const LIST = { duration: 300, easing: 'cubic-bezier(.22, 1, .36, 1)' };
const BAR = { duration: 800, easing: 'cubic-bezier(.22, 1, .36, 1)' };
const LEAVE = { duration: 90, easing: 'ease-out', fill: 'forwards' };
const ENTER_MS = 160;
const ENTER_DELAY = 80;
const STAGGER = 24;
const COUNT_MS = 700;
const MOVE = 'move';

const reduced = matchMedia('(prefers-reduced-motion: reduce)');
export const still = () => reduced.matches || document.hidden;
export const moving = (root) => root.getAnimations({ subtree: true }).some(({ id }) => id === MOVE);

const animate = (node, frames, options) => node.animate(frames, { id: MOVE, ...options });

// 連線要跟著方框走，直接用動畫進度算位置；每一格都量版面的話，切換時會掉到 30fps。
const moves = new WeakMap();
export function moveOf(node) {
  const move = moves.get(node);
  if (!move) return { x: 0, y: 0, opacity: 1 };
  const progress = move.animation.effect.getComputedTiming().progress ?? 1;
  return move.enter ? { x: 0, y: 0, opacity: progress } : { x: move.dx * (1 - progress), y: move.dy * (1 - progress), opacity: 1 };
}
const onScreen = (top, height) => top < innerHeight && top + height > 0;

const barOf = (node) => node.querySelector('[data-bar]');

function barRatio(node) {
  const bar = barOf(node);
  const track = bar?.parentElement.getBoundingClientRect().width;
  return track ? bar.getBoundingClientRect().width / track : 0;
}

// 記下目前畫面上每個項目的位置，動到一半也算，下一段動畫才接得起來。
export function capture(root) {
  if (still() || !root.getClientRects().length) return null;
  return new Map([...root.children].map((card) => {
    const box = card.getBoundingClientRect();
    const items = new Map(!onScreen(box.top, box.height) ? [] : [...card.querySelectorAll('[data-key]')].map((node) => {
      const rect = node.getBoundingClientRect();
      return [node.dataset.key, { node, x: rect.left - box.left, y: rect.top - box.top, width: rect.width, height: rect.height, bar: barRatio(node) }];
    }));
    const count = card.querySelector('[data-count]');
    return [card.dataset.card, { top: box.top, height: box.height, items, count: Number(count?.dataset.now ?? count?.dataset.count) }];
  }));
}

function countUp(node, from) {
  const to = Number(node.dataset.count);
  if (!Number.isFinite(from) || from === to) return;
  const text = node.textContent;
  // 途中位數可能比終值多，先鎖住這一行，免得換行把下面的內容推來推去。
  const line = node.parentElement;
  const wrapped = node.nextElementSibling?.offsetTop >= node.offsetTop + node.offsetHeight / 2;
  line.style.height = `${line.offsetHeight}px`;
  if (!wrapped) line.style.flexWrap = 'nowrap';
  const start = performance.now();
  const step = (now) => {
    if (!node.isConnected) return;
    const x = Math.min(1, Math.max(0, now - start) / COUNT_MS);
    const value = from + (to - from) * (1 - (1 - x) ** 4);
    node.dataset.now = value;
    node.textContent = x < 1 ? Math.round(value).toLocaleString('en-US') : text;
    if (x < 1) requestAnimationFrame(step);
    else {
      delete node.dataset.now;
      line.style.height = '';
      line.style.flexWrap = '';
    }
  };
  node.textContent = Math.round(from).toLocaleString('en-US');
  requestAnimationFrame(step);
}

function moveItems(card, box, old) {
  if (!old.items.size) return;
  const flow = card.querySelector('.flow');
  const nodes = [...card.querySelectorAll('[data-key]')];
  // 先量完所有終點再開始動，否則量到的是動畫中的位置。
  const targets = nodes.map((node) => ({ node, rect: node.getBoundingClientRect(), bar: barRatio(node) }));
  let entering = 0;
  for (const { node, rect, bar } of targets) {
    if (!onScreen(rect.top, rect.height)) continue;
    const from = old.items.get(node.dataset.key);
    if (!from) {
      const animation = animate(node, [{ opacity: 0, offset: 0 }], { duration: ENTER_MS, delay: (flow ? ENTER_DELAY : 0) + Math.min(entering++, 6) * STAGGER, easing: LIST.easing, fill: 'backwards' });
      if (flow) moves.set(node, { enter: true, animation });
      continue;
    }
    const [dx, dy] = [from.x - (rect.left - box.left), from.y - (rect.top - box.top)];
    const start = { transform: `translate(${dx}px, ${dy}px)` };
    const end = { transform: 'translate(0, 0)' };
    if (flow && Math.abs(from.width - rect.width) > 1) {
      start.width = `${from.width}px`;
      end.width = `${rect.width}px`;
    }
    if (Math.abs(dx) >= .5 || Math.abs(dy) >= .5 || start.width) {
      const animation = animate(node, [start, end], flow ? GLIDE : LIST);
      if (flow) moves.set(node, { dx: dx + (from.width - rect.width) / 2, dy, animation });
    }
    if (bar > 0 && Math.abs(from.bar - bar) >= .002) barOf(node).animate([{ transform: `scaleX(${from.bar / bar})` }, { transform: 'scaleX(1)' }], BAR);
  }

  if (!flow) return;
  const offset = flow.getBoundingClientRect();
  const kept = new Set(nodes.map((node) => node.dataset.key));
  for (const [key, { node, x, y, width, height }] of old.items) {
    if (kept.has(key) || !node.classList.contains('node')) continue;
    node.removeAttribute('data-key');
    node.classList.add('leaving');
    node.inert = true;
    Object.assign(node.style, { left: `${x + box.left - offset.left}px`, top: `${y + box.top - offset.top}px`, width: `${width}px`, height: `${height}px` });
    flow.append(node);
    node.animate([{ opacity: 1 }, { opacity: 0 }], LEAVE).finished.then(() => node.remove(), () => node.remove());
  }
}

// anchor 之上的卡片直接就定位，否則會推動使用者正在看的內容。
export function play(root, before, anchor) {
  if (!before || still()) return;
  const cards = [...root.children].map((card) => ({ card, box: card.getBoundingClientRect(), old: before.get(card.dataset.card) }));
  const first = Math.max(0, cards.findIndex(({ card }) => card.dataset.card === anchor));
  const base = cards[first];
  cards.forEach(({ card, box, old }, i) => {
    if (!old) return;
    moveItems(card, box, old);
    const count = card.querySelector('[data-count]');
    if (count) countUp(count, old.count);
    if (i < first || !base.old) return;

    const shift = (old.top - base.old.top) - (box.top - base.box.top);
    if (Math.abs(shift) >= .5 && (onScreen(box.top, box.height) || onScreen(box.top + shift, box.height))) {
      card.animate([{ transform: `translateY(${shift}px)` }, { transform: 'translateY(0)' }], GLIDE);
    }
    if (Math.abs(box.height - old.height) > 1 && onScreen(box.top, box.height)) {
      card.animate([{ transform: `scaleY(${old.height / box.height})` }, { transform: 'scaleY(1)' }], { ...GLIDE, pseudoElement: '::before' });
    }
  });
}

const LENS = { duration: 420, easing: 'cubic-bezier(.3, 1.2, .4, 1)' };

// 選取鏡片移動時順著方向拉長一點，到位後彈回來。
export function stretch(lens, elapsed = 0) {
  if (still()) return;
  lens.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.16, .92)', offset: .35 }, { transform: 'scale(.98, 1.02)', offset: .75 }, { transform: 'scale(1)' }],
    { duration: LENS.duration, easing: 'ease-out', pseudoElement: '::before' }).currentTime = elapsed;
}

// shape 是拖曳放手當下的縮放，有的話從那個形狀彈回原形。
export function slideLens(lens, from, to, elapsed, shape = '') {
  if (still() || elapsed >= LENS.duration) return null;
  const animation = lens.animate([{ transform: `translateX(${from * 100}%)${shape}` }, { transform: `translateX(${to * 100}%)${shape && ' scale(1, 1)'}` }], LENS);
  animation.currentTime = elapsed;
  if (!shape) stretch(lens, elapsed);
  return animation;
}
