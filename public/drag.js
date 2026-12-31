import { slideLens } from './motion.js';

// 規則與彈簧參數取自 unzoid/liquid-glass（MIT）的 motion/lens.ts。
// 原版每一格都要重算折射，iPhone 上太重，所以只動位移與縮放，折射改用亮邊表現。
const FOLLOW = { ratio: .85, response: .2 };
const SETTLE = { ratio: .85, response: .4 };
const LIFT = { ratio: 1, response: .25 };
const SLOP = 6;
const PULL = 12;

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const rubber = (distance) => Math.sign(distance) * (1 - 1 / (Math.abs(distance) * .55 / PULL + 1)) * PULL;

function step(spring, target, { ratio, response }, dt) {
  const omega = (2 * Math.PI) / response;
  const x = spring.value - target;
  if (ratio === 1) {
    const b = spring.velocity + omega * x;
    const decay = Math.exp(-omega * dt);
    spring.value = target + (x + b * dt) * decay;
    spring.velocity = (b - omega * (x + b * dt)) * decay;
    return;
  }
  const damp = ratio * omega;
  const wave = omega * Math.sqrt(1 - ratio * ratio);
  const decay = Math.exp(-damp * dt);
  const b = (spring.velocity + damp * x) / wave;
  const [cos, sin] = [Math.cos(wave * dt), Math.sin(wave * dt)];
  spring.value = target + decay * (x * cos + b * sin);
  spring.velocity = decay * ((b * wave - damp * x) * cos - (x * wave + damp * b) * sin);
}

let active = null;
// 手指還按著時不要重畫，否則正在拖的東西會被換掉。
export const dragging = () => active !== null;

// up 回傳 true 代表這一下已經處理完，後面跟著的點擊要略過。
export function grab(bar, { axis = 'x', down, move, up }) {
  let used = false;
  let locked = false;
  bar.addEventListener('pointerdown', (start) => {
    if (!start.isPrimary || start.button) return;
    // 主要手指又按下，代表上一次的放手事件遺失了
    active?.(false);
    used = locked = false;
    if (down?.(start) === false) return;
    const stop = new AbortController();
    const finish = active = (commit) => {
      stop.abort();
      active = null;
      used = up(commit, locked) === true;
    };
    const on = (type, run) => addEventListener(type, (event) => { if (event.pointerId === start.pointerId) run(event); }, { signal: stop.signal });
    on('pointermove', (event) => {
      if (!bar.isConnected) return finish(false);
      const [dx, dy] = [event.clientX - start.clientX, event.clientY - start.clientY];
      const [along, across] = axis === 'x' ? [dx, dy] : [dy, dx];
      if (!locked) {
        if (Math.max(Math.abs(along), Math.abs(across)) < SLOP) return;
        // 方向不對就是要捲動頁面，放手讓它捲。
        if (Math.abs(across) > Math.abs(along) && getComputedStyle(bar).touchAction !== 'none') return finish(false);
        locked = true;
      }
      move(along, event);
    });
    on('pointerup', () => finish(true));
    on('pointercancel', () => finish(false));
  });
  bar.addEventListener('touchmove', (event) => { if (locked && event.cancelable) event.preventDefault(); }, { passive: false });
  bar.addEventListener('touchend', (event) => { if (used && event.cancelable) event.preventDefault(); }, { passive: false });
  bar.addEventListener('click', (event) => {
    // detail 是 0 代表來自鍵盤或 VoiceOver
    if (used && event.detail) { event.stopPropagation(); event.preventDefault(); }
    used = false;
  }, true);
}

export function mark(options, near) {
  options.forEach((option) => option.classList.toggle('near', option === near));
}

// eager：一按下鏡片就過去（底部選單）。否則等確定是左右拖才動，免得捲動頁面時鏡片跟著晃。
export function dragLens(bar, lens, { eager = false, pick }) {
  const at = { value: 0, velocity: 0 };
  const lift = { value: 0, velocity: 0 };
  let options = [];
  let home = 0;
  let from = 0;
  let target = 0;
  let width = 0;
  let last = 0;
  let frame = 0;
  let follow = SETTLE;
  let shape = '';

  function tick(now) {
    const dt = clamp((now - last) / 1000, 0, .064);
    last = now;
    step(at, target, follow, dt);
    step(lift, 1, LIFT, dt);
    const rush = Math.tanh(Math.abs(at.velocity) * width / 1200);
    const inside = eager ? clamp(at.value, 0, options.length - 1) : at.value;
    shape = ` scale(${(1 + lift.value * 12 / width) * (1 + rush * .14)}, ${(1 + lift.value * 10 / lens.offsetHeight) * (1 - rush * .1)})`;
    lens.style.transform = `translateX(${inside * 100}%)${shape}`;
    // 底部選單是浮著的，拉過頭時整條一起被帶過去
    if (eager) bar.style.translate = `${(at.value - inside) * width}px`;
    frame = requestAnimationFrame(tick);
  }

  function hold() {
    // 上一段動畫還沒停就再按，從眼前的位置接下去。
    at.value = new DOMMatrix(getComputedStyle(lens).transform).m41 / width;
    at.velocity = lift.value = lift.velocity = 0;
    lens.getAnimations({ subtree: true }).forEach((animation) => animation.cancel());
    bar.classList.add('held');
    target = from;
    last = performance.now();
    frame = requestAnimationFrame(tick);
    mark(options, options[from]);
  }

  grab(bar, {
    down(event) {
      options = [...bar.querySelectorAll('button')];
      width = lens.offsetWidth;
      home = Math.max(0, options.findIndex((option) => option.matches('[aria-current], [aria-checked="true"], .active')));
      const pressed = options.indexOf(event.target.closest('button'));
      from = pressed < 0 ? home : pressed;
      follow = SETTLE;
      if (eager) hold();
    },
    move(distance) {
      if (!frame) hold();
      const raw = from + distance / width;
      const edge = clamp(raw, 0, options.length - 1);
      follow = FOLLOW;
      target = edge + rubber((raw - edge) * width) / width;
      mark(options, options[Math.round(edge)]);
    },
    up(commit, moved) {
      if (!frame) return false;
      cancelAnimationFrame(frame);
      frame = 0;
      const next = commit ? Math.round(clamp(target, 0, options.length - 1)) : home;
      const position = eager ? clamp(at.value, 0, options.length - 1) : at.value;
      bar.classList.remove('held');
      bar.style.translate = '';
      lens.style.transform = '';
      mark(options);
      const slide = slideLens(lens, position, next, 0, shape);
      if (commit && (next !== home || !moved)) pick(options[next], { position, shape, slide });
      return true;
    }
  });
}
