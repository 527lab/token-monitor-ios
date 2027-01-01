import { dragLens, grab, mark } from './drag.js';
import strings from './recap/strings.js';
import { compact, costFull, costShort, duration, el, setCurrency } from './ui.js';

const SCRIPTS = ['model', 'engine', 'formations', 'stage', 'story', 'card', 'view'];
const STORE = 'tm.recap.v1';
const FRESH_MS = 10 * 60_000;
const MODEL_LABELS = 6;

// 會話的開始時間只有本月的，文字要講清楚，免得以為是全年。
const TEXT = {
  ...strings,
  'dashboard.recap.clock.ask': '猜猜看，你這個月最常在幾點開始？',
  'dashboard.recap.clock.title': '{hour}，\n本月有 {count} 個會話從這時開始',
  'dashboard.recap.basis.time': '本月 {pct}% 的會話在 22:00 至 06:00 開始'
};
const t = (key, values = {}) => String(TEXT[key] ?? key).replace(/\{(\w+)\}/g, (_, name) => values[name] ?? '');

const root = document.getElementById('recap');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const padding = [0, 0];

let controller = null;
let controllerRoot = null;
let starting = null;
let preparing = null;
let fetchController = null;
let data = null;
let loadedAt = 0;
let loadedKey = '';
let edition = 0;
let shown = false;

function script(name) {
  return new Promise((resolve, reject) => {
    const node = Object.assign(document.createElement('script'), { src: `/recap/${name}.js`, onload: resolve, onerror: () => reject(new Error('回顧載入失敗。')) });
    document.head.append(node);
  });
}

function style() {
  return new Promise((resolve, reject) => {
    const node = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/recap/recap.css', onload: resolve, onerror: () => reject(new Error('回顧載入失敗。')) });
    document.head.prepend(node);
  });
}

function measure() {
  const bar = root.querySelector('.recap-bar');
  padding[0] = document.querySelector('.bar').getBoundingClientRect().bottom;
  padding[1] = innerHeight - (bar || document.querySelector('.tabs')).getBoundingClientRect().top;
}

// 原版的切換鈕和章節列每次都會重建，所以等手指碰到時才接上拖曳。
function dragChoice(seg) {
  const buttons = [...seg.querySelectorAll('button')];
  const lens = el('i', { className: 'seg-lens', ariaHidden: 'true' });
  seg.style.setProperty('--count', buttons.length);
  seg.style.setProperty('--index', Math.max(0, buttons.findIndex((button) => button.matches('.active'))));
  seg.classList.add('has-lens');
  seg.prepend(lens);
  dragLens(seg, lens, {
    async pick(button, { slide }) {
      seg.style.setProperty('--index', buttons.indexOf(button));
      buttons.forEach((other) => other.classList.toggle('active', other === button));
      await slide?.finished.catch(() => {});
      button.click();
    }
  });
}

function dragChapters(track) {
  const stops = [...track.children];
  let near = null;
  grab(track, {
    move(_, { clientX }) {
      const gap = (stop) => { const box = stop.getBoundingClientRect(); return Math.abs(clientX - (box.left + box.right) / 2); };
      near = stops.reduce((best, stop) => (gap(stop) < gap(best) ? stop : best));
      mark(stops, near);
    },
    up(commit, moved) {
      mark(stops);
      if (commit && moved) near.click();
      return moved;
    }
  });
}

// 開關：按住滑塊會浮起，拖過一半放手就切換；輕點交給瀏覽器原本的勾選。
function dragSwitch(input) {
  let from = 0;
  let at = 0;
  grab(input, {
    down() {
      from = at = Number(input.checked);
      input.classList.add('held');
    },
    move(distance) {
      const { width } = input.getBoundingClientRect();
      const travel = width - parseFloat(getComputedStyle(input, '::before').width) - 4;
      at = Math.min(1, Math.max(0, from + distance / travel));
      input.style.setProperty('--at', at);
      input.classList.toggle('flip', Math.round(at) !== from);
    },
    up(commit, moved) {
      input.classList.remove('held', 'flip');
      input.style.removeProperty('--at');
      if (commit && moved && Math.round(at) !== from) input.click();
      return moved;
    }
  });
}

const wired = new WeakSet();
root.addEventListener('pointerdown', ({ target }) => {
  const bar = target.closest('.seg[role=group], .recap-track, .recap-card-cost input');
  if (!bar || wired.has(bar)) return;
  wired.add(bar);
  // 原版把整頁當成可旋轉的畫布，碰到縫隙時不要讓它跟著轉。
  bar.addEventListener('pointerdown', (event) => event.stopPropagation());
  if (bar.matches('input')) dragSwitch(bar);
  else if (bar.matches('.seg')) dragChoice(bar);
  else dragChapters(bar);
}, true);

function toFile({ dataUrl, defaultName }) {
  const bytes = Uint8Array.from(atob(dataUrl.split(',')[1]), (char) => char.charCodeAt(0));
  return new File([bytes], defaultName, { type: 'image/png' });
}

async function saveImage(image) {
  const file = toFile(image);
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return {};
    } catch (error) {
      if (error.name === 'AbortError') return { canceled: true };
      throw error;
    }
  }
  const url = URL.createObjectURL(file);
  Object.assign(document.createElement('a'), { href: url, download: file.name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return {};
}

const copyImage = (dataUrl) =>
  navigator.clipboard.write([new ClipboardItem({ 'image/png': toFile({ dataUrl, defaultName: 'recap.png' }) })]);

async function start() {
  // iOS Safari 沒有 requestIdleCallback，原版靠它提前準備下一幕。
  window.requestIdleCallback ||= (run) => setTimeout(() => run({ didTimeout: false, timeRemaining: () => 10 }), 60);
  window.cancelIdleCallback ||= clearTimeout;
  await style();
  for (const name of SCRIPTS) await script(name);

  const { TokenMonitorRecapStage: stage, TokenMonitorRecapModel: model, TokenMonitorRecapStory: story } = window;
  // 原版寫死電腦版標題列與控制列的高度，手機要換成自己的。
  const { createStage } = stage;
  stage.createStage = (options) => createStage({ ...options, edgePadding: padding });
  // 手機窄，模型那一幕只標用量最高的幾個名稱，不帶用量和價格，才不會把圖蓋住。
  const { tell } = story;
  story.tell = (id, context) => {
    const told = tell(id, context);
    if (id !== 'models') return told;
    const top = new Set(context.snap.models.map((m) => m.id).slice(0, MODEL_LABELS));
    told.labels = Object.fromEntries(Object.entries(told.labels)
      .filter(([, label]) => label.strong || top.has(label.name))
      .map(([key, label]) => [key, { ...label, value: '', cost: '' }]));
    return told;
  };
  // 子代理佔比要有完整的逐筆會話才算得準。
  const { buildRecapSnapshot } = model;
  model.buildRecapSnapshot = (...args) => {
    const snapshot = buildRecapSnapshot(...args);
    if (data.partial && snapshot.axes) snapshot.axes = snapshot.axes.filter(({ id }) => id !== 'crew');
    return snapshot;
  };

  const tool = (id) => data.tools[id] || { name: id, icon: 'token-monitor', color: '#8090a6' };
  controller = window.TokenMonitorRecapView.createRecapController({
    container: root,
    t,
    getTodayKey: () => data.todayKey,
    formatTokens: compact,
    formatDuration: duration,
    formatCost: costShort,
    formatCostInFull: (usd, final) => costFull(usd, final),
    clientLabel: (id) => tool(id).name,
    clientIcon: (id) => `icon recap-icon-${tool(id).icon}`,
    vendorColor: (id) => tool(id).color,
    copyImage,
    saveImage,
    reduceMotion: () => reduced.matches
  });
  controllerRoot = root.firstElementChild;
}

function mountController() {
  if (controllerRoot && controllerRoot.parentNode !== root) root.replaceChildren(controllerRoot);
}

function update() {
  const { history, sessions } = data;
  const currency = data.display?.currency === 'TWD' ? 'TWD' : 'USD';
  setCurrency(currency);
  for (const { icon } of Object.values(data.tools)) {
    document.styleSheets[0].insertRule(`.recap-icon-${icon} { --icon: url(/icons/${icon}.svg); }`);
  }
  // 原版只在用量差 5% 以上時才重排，多出一章或手動重新整理時要另外通知它。
  const { chapterIds } = window.TokenMonitorRecapModel.buildRecapSnapshot(history, { todayKey: data.todayKey, sessions });
  root.style.setProperty('--ui-text-scale', Math.min(1.25, Math.max(.95, parseFloat(getComputedStyle(document.documentElement).fontSize) / 17)));
  mountController();
  controller.update({
    history,
    sessions: () => sessions,
    sessionWeight: [sessions.length, sessions.reduce((sum, s) => sum + s.totalTokens, 0)],
    titlesKey: 'true',
    deviceNames: {},
    namesKey: '',
    sourceKey: `${edition}:${chapterIds}`,
    deviceId: 'all',
    values: {},
    yearNotes: {},
    locale: 'zh-TW',
    currency,
    formatKey: `${currency}:zh`,
    lookKey: root.style.getPropertyValue('--ui-text-scale')
  });
  measure();
}

function message(text, retry) {
  const box = Object.assign(document.createElement('p'), { className: 'recap-message', textContent: text });
  root.replaceChildren(box);
  if (retry) box.append(Object.assign(document.createElement('button'), { type: 'button', textContent: '再試一次', onclick: retry }));
}

async function fetchRecap(request, cacheKey, generation) {
  const current = new AbortController();
  fetchController = current;
  try {
    const fresh = await request('/mobile/recap', current.signal);
    if (generation !== edition) return false;
    data = fresh;
    loadedAt = Date.now();
    loadedKey = cacheKey;
    try { localStorage.setItem(STORE, JSON.stringify({ key: cacheKey, data })); } catch { /* 空間不足就不留離線版本 */ }
    return true;
  } catch (error) {
    if (current.signal.aborted || generation !== edition) return false;
    // 先播手機裡的舊資料；loadedAt 沒更新，所以下次畫面更新時會再抓一次。
    try {
      const saved = JSON.parse(localStorage.getItem(STORE) || 'null');
      if (saved?.key === cacheKey) {
        data = saved.data;
        loadedKey = cacheKey;
      }
    } catch { /* 儲存空間不可用或舊快取損壞 */ }
    if (!data) throw error;
    return false;
  } finally {
    if (fetchController === current) fetchController = null;
  }
}

export async function showRecap(request, { force = false, cacheKey = 'default' } = {}) {
  shown = true;
  if (controller) controller.setActive(!document.hidden);
  if (!force && controller && loadedKey === cacheKey && Date.now() - loadedAt < FRESH_MS) return true;
  if (force) {
    edition += 1;
    fetchController?.abort();
    starting = null;
  }
  if (starting) return starting;
  if (!controller) message('正在整理你的一年…');
  const generation = edition;
  const task = (async () => {
    try {
      const fresh = await fetchRecap(request, cacheKey, generation);
      if (generation !== edition) return false;
      if (!controller) {
        if (!preparing) {
          const boot = start();
          preparing = boot;
          boot.then(
            () => { if (preparing === boot) preparing = null; },
            () => { if (preparing === boot) preparing = null; }
          );
        }
        await preparing;
      }
      if (generation !== edition) return false;
      update();
      controller.setActive(shown && !document.hidden);
      return fresh;
    } catch (error) {
      if (generation === edition && (!controller || controllerRoot?.parentNode !== root)) message(error.message, () => showRecap(request, { cacheKey }));
      return false;
    } finally {
      if (starting === task) starting = null;
    }
  })();
  starting = task;
  return task;
}

export function resetRecap() {
  edition += 1;
  fetchController?.abort();
  fetchController = null;
  starting = null;
  data = null;
  loadedAt = 0;
  loadedKey = '';
  controller?.setActive(false);
  root.replaceChildren();
}

export function hideRecap() {
  shown = false;
  controller?.setActive(false);
}

document.addEventListener('visibilitychange', () => { if (shown) controller?.setActive(!document.hidden); });
addEventListener('resize', () => {
  if (!controller || !shown) return;
  measure();
  controller.resize();
});
