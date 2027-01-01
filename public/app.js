import { dragging, dragLens, grab, mark } from './drag.js';
import { stretch } from './motion.js';
import { renderOverview } from './overview.js';
import { loadRank, showRank } from './rank.js';
import { hideRecap, resetRecap, showRecap } from './recap.js';
import { renderTrends } from './trends.js';
import { ago, el, icon, setCurrency, setRate } from './ui.js';

const STORE_KEY = 'tm.key';
const STORE_DATA = 'tm.data.v3';
const STORE_VIEW = 'tm.view.v2';
const STORE_DEVICE = 'tm.device.v1';
const POLL_MS = 20_000;
const TIMEOUT_MS = 15_000;
const OFFLINE_MS = 30 * 60_000;
const FEEDBACK_MS = 1600;
const RESUME_MS = 10_000;
const PAGES = ['overview', 'trends', 'rank', 'recap'];
const TITLES = { rank: '社群排行榜', recap: '用量回顧' };
const PERIODS = { today: '今日', yesterday: '昨日', week: '本週', last7: '7 天', last30: '30 天', month: '本月', allTime: '總計' };

const $ = (id) => document.getElementById(id);
const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;

const store = {
  get(name) { try { return localStorage.getItem(name); } catch { return null; } },
  set(name, value) { try { localStorage.setItem(name, value); } catch { /* 私密瀏覽或空間不足 */ } },
  remove(name) { try { localStorage.removeItem(name); } catch { /* 私密瀏覽或儲存空間不可用 */ } }
};

function parse(text) { try { return JSON.parse(text); } catch { return null; } }

const view = { page: 'overview', range: 'today', ...parse(store.get(STORE_VIEW)) };
let selectedDevice = store.get(STORE_DEVICE) || null;
let data = parse(store.get(STORE_DATA));
if (data && selectedDevice && data.selected !== selectedDevice) {
  data = null;
  store.remove(STORE_DATA);
}
let key = readKey();
let failure = null;
let request = null;
let drawn = '';
let content = '';
let version = 0;

function keyFrom(text) {
  const value = String(text || '').trim();
  const match = value.match(/[#&]k=([\w-]{32,})/) || value.match(/^([\w-]{32,})$/);
  return match ? match[1] : null;
}

function readKey() {
  const fromLink = keyFrom(location.hash);
  if (fromLink) store.set(STORE_KEY, fromLink);
  // 主畫面圖示和 Safari 不共用儲存空間，所以 Safari 裡要保留網址上的金鑰，加入主畫面時才帶得過去。
  if (fromLink && standalone) history.replaceState(null, '', '/');
  return fromLink || store.get(STORE_KEY);
}

function notice() {
  const { device } = data;
  if (failure) return `${failure}以下是舊資料，更新時間：${ago(data.now)}。`;
  if (device.offline) return `${device.name} 沒有在回報，最後一次是 ${ago(device.receivedAt)}。電腦關機或 Token Monitor 沒開時會這樣。`;
  return '';
}

function showNotice(text) {
  const page = $(view.page);
  const before = page.getBoundingClientRect().top;
  $('notice').textContent = text;
  $('notice').hidden = !text;
  if (scrollY > 0) scrollBy({ top: page.getBoundingClientRect().top - before, behavior: 'instant' });
}

function render() {
  if (!data || dragging()) return;
  data.device.offline = !data.device.online || Date.now() - Date.parse(data.device.receivedAt) > OFFLINE_MS;
  setRate(data.usdToTwd);
  setCurrency(data.display?.currency);
  $('pair').hidden = true;
  $('app').hidden = false;
  // 排行與回顧和電腦在不在線上無關
  showNotice(TITLES[view.page] ? '' : notice());

  // 內容沒變就不重畫，避免每 20 秒閃一下；倒數時間每分鐘更新一次。
  const signature = JSON.stringify([view, version, failure, data.device.offline, ago(data.device.receivedAt), Math.floor(Date.now() / 60_000)]);
  if (signature === drawn) return;
  drawn = signature;

  showPage(view.page);
  if (view.page === 'trends') renderTrends($('trends'), data);
  else if (view.page === 'rank') showRank($('rank'), data.leaderboard);
  else if (view.page === 'recap') showRecap((path, signal) => authorized(devicePath(path), signal), { cacheKey: selectedDevice || 'default' });
  else renderOverview($('overview'), data, view.range);
}

function showPage(page) {
  document.documentElement.dataset.page = page;
  for (const name of PAGES) $(name).hidden = name !== page;
  for (const button of $('tabs').querySelectorAll('button')) {
    if (button.dataset.value === page) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  $('tabs').style.setProperty('--tab', PAGES.indexOf(page));
  $('period').hidden = page !== 'overview';
  $('period-label').textContent = PERIODS[view.range];
  if (page !== 'recap') hideRecap();
}

function showPairing(message) {
  if (message) $('pair-message').textContent = message;
  $('app').hidden = true;
  $('pair').hidden = false;
}

function deviceMissing({ wanted, available = [] }) {
  return available.length
    ? `Hub 裡找不到「${wanted}」，目前只有：${available.join('、')}。請把 wrangler.toml 的 MOBILE_DEVICE 改成正確名稱，再執行一次 setup.bat。`
    : `已經連上，但還沒收到「${wanted}」的資料。請在電腦的 Token Monitor 選「連接到 Hub」，貼上網址和密鑰。這頁會自動更新。`;
}

async function authorized(path, signal) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) controller.abort();
  try {
    const response = await fetch(path, {
      headers: { authorization: `Bearer ${key}` },
      cache: 'no-store',
      signal: controller.signal
    }).catch(() => {
      throw new Error('連不上 Hub，請檢查網路。');
    });
    if (!response.ok) throw new Error(`Hub 回報錯誤（${response.status}）。`);
    return await response.json();
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

function devicePath(path) {
  return selectedDevice ? `${path}?device=${encodeURIComponent(selectedDevice)}` : path;
}

function syncDevicePicker(body) {
  const picker = $('device-picker');
  const choices = [
    { id: 'all', name: '全部裝置' },
    ...(body.devices || [])
  ];
  picker.replaceChildren(...choices.map(({ id, name }) => {
    const option = document.createElement('option');
    option.value = id;
    option.textContent = name;
    return option;
  }));
  const active = selectedDevice || body.selected || 'all';
  picker.value = choices.some(({ id }) => id === active) ? active : 'all';
}

// 主畫面 App 會一直留在記憶體，部署後要自己換新版。只在剛打開或手動重新整理時換，看到一半不打斷。
let running;
let resumedAt = Date.now();
function outdated(version) {
  running ??= version;
  return version !== running && Date.now() - resumedAt < RESUME_MS;
}

async function load() {
  if (request || !key) return;
  const current = new AbortController();
  request = current;
  const timer = setTimeout(() => current.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(devicePath('/mobile/data'), {
      headers: { authorization: `Bearer ${key}`, 'x-have': data?.rev || '' },
      cache: 'no-store',
      signal: current.signal
    });
    const body = response.ok ? await response.json() : await response.json().catch(() => ({}));
    if (request !== current) return;
    if (response.status === 401) return showPairing('金鑰不正確或已更換。請重新掃描電腦上 pair.html 的 QR Code。');
    if (response.status === 404 && body.error === 'device_not_found') {
      if (selectedDevice && selectedDevice !== 'all') {
        selectedDevice = 'all';
        store.set(STORE_DEVICE, selectedDevice);
        $('device-picker').value = 'all';
        request = null;
        resetSelectedData();
        return load();
      }
      return showPairing(deviceMissing(body));
    }
    if (!response.ok) throw new Error(`Hub 回報錯誤（${response.status}）。`);
    if (outdated(body.app)) return location.reload();
    failure = null;
    if (body.unchanged) {
      data.now = body.now;
      return render();
    }
    data = body;
    syncDevicePicker(body);
    const { now, rev, app, device, ...rest } = body;
    const next = JSON.stringify(rest);
    if (next !== content) { content = next; version += 1; }
    render();
    // 寫入較慢，等畫面更新完再存。
    setTimeout(() => store.set(STORE_DATA, JSON.stringify(body)), 300);
  } catch (error) {
    if (request !== current) return;
    failure = error.message.startsWith('Hub') ? error.message : '連不上 Hub，請檢查網路。';
    if (data) render();
    else showPairing(failure);
  } finally {
    clearTimeout(timer);
    if (request === current) request = null;
  }
}

let feedback;
async function refresh() {
  const button = $('refresh');
  clearTimeout(feedback);
  button.className = 'icon-button busy';
  // iPhone 從背景回來時，舊的連線可能卡住不會結束，手動重新整理要直接放棄它。
  request?.abort();
  request = null;
  resumedAt = Date.now();
  const reload = {
    rank: () => loadRank({ force: true }),
    recap: () => showRecap((path, signal) => authorized(devicePath(path), signal), { force: true, cacheKey: selectedDevice || 'default' })
  }[view.page];
  const [, extra] = await Promise.all([
    load(),
    reload ? reload() : true,
    new Promise((resolve) => setTimeout(resolve, 500))
  ]);
  const failed = failure || !extra;
  button.className = `icon-button ${failed ? 'failed' : 'done'}`;
  $('refresh-status').textContent = failed ? '重新整理失敗' : '已是最新資料';
  feedback = setTimeout(() => {
    button.className = 'icon-button';
    $('refresh-status').textContent = '';
  }, FEEDBACK_MS);
}

function change(name, value) {
  view[name] = value;
  store.set(STORE_VIEW, JSON.stringify(view));
  render();
}

function resetSelectedData() {
  data = null;
  content = '';
  drawn = '';
  version += 1;
  store.remove(STORE_DATA);
  $('overview').replaceChildren();
  $('trends').replaceChildren();
  $('notice').textContent = '正在切換裝置…';
  $('notice').hidden = false;
  resetRecap();
}

function chooseDevice(value) {
  if (!value || value === (selectedDevice || data?.selected || 'all')) return;
  selectedDevice = value;
  store.set(STORE_DEVICE, selectedDevice);
  request?.abort();
  request = null;
  resetSelectedData();
  load();
}

// 每一頁各自記住捲動位置，切回來時停在原本的地方。
const places = {};
function changePage(page) {
  if (page === view.page) return scrollTo({ top: 0, behavior: 'smooth' });
  places[view.page] = scrollY;
  showPage(page);
  scrollTo({ top: places[page] || 0, behavior: 'instant' });
  change('page', page);
}

function togglePeriods(open) {
  const menu = $('period-menu');
  $('period').setAttribute('aria-expanded', open);
  $('period-scrim').hidden = !open;
  menu.hidden = !open;
  if (!open) return;
  menu.replaceChildren(el('i', { className: 'menu-glow', ariaHidden: 'true' }), ...Object.entries(PERIODS).map(([value, label]) =>
    el('button', { type: 'button', role: 'option', ariaSelected: String(value === view.range), onclick: () => { togglePeriods(false); $('period').focus({ preventScroll: true }); change('range', value); } },
      icon('check'), label)));
  menu.style.touchAction = menu.scrollHeight > menu.clientHeight ? 'pan-y' : 'none';
  menu.querySelector('[aria-selected=true]').focus({ preventScroll: true });
}

// 從按鈕或選單裡按住往下滑，手指停在哪一項就選哪一項。
function slidePeriods() {
  const menu = $('period-menu');
  let near = null;
  return {
    axis: 'y',
    down: () => { near = null; },
    move(_, { clientX, clientY }) {
      if (menu.hidden) togglePeriods(true);
      const rows = [...menu.querySelectorAll('button')];
      // 選單彈出時還在放大，所以用排版位置算，不量畫面上的位置。
      const [x, y] = [clientX - menu.offsetLeft, clientY - menu.offsetTop + menu.scrollTop];
      near = x < 0 || x > menu.offsetWidth ? undefined : rows.find((row) => y >= row.offsetTop && y < row.offsetTop + row.offsetHeight);
      mark(rows, near);
      menu.classList.toggle('held', Boolean(near));
      if (near) menu.style.setProperty('--row', `${near.offsetTop}px`);
    },
    up(commit, moved) {
      menu.classList.remove('held');
      mark([...menu.querySelectorAll('button')]);
      if (commit && moved) near?.click();
      return moved;
    }
  };
}

if (!PERIODS[view.range]) view.range = 'today';
if (!PAGES.includes(view.page)) view.page = 'overview';
try { localStorage.removeItem('tm.data.v2'); } catch { /* 舊版格式 */ }
document.addEventListener('keydown', () => { document.documentElement.dataset.keyboard = ''; }, true);
document.addEventListener('pointerdown', () => { delete document.documentElement.dataset.keyboard; }, true);
$('tabs').addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.dataset.value !== view.page) stretch($('tabs').querySelector('.lens'));
  changePage(button.dataset.value);
});
dragLens($('tabs'), $('tabs').querySelector('.lens'), { eager: true, pick: (button) => changePage(button.dataset.value) });
grab($('period'), slidePeriods());
grab($('period-menu'), slidePeriods());
$('period').addEventListener('click', () => togglePeriods($('period-menu').hidden));
// 等到 click 才收起：太早收的話，同一下點擊會落到底下的方框。
$('period-scrim').addEventListener('click', () => togglePeriods(false));
$('period-menu').addEventListener('keydown', (event) => {
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (event.key === 'Escape') { togglePeriods(false); $('period').focus(); }
  if (!step) return;
  event.preventDefault();
  const options = [...$('period-menu').querySelectorAll('button')];
  options[(options.indexOf(document.activeElement) + step + options.length) % options.length].focus();
});
$('refresh').addEventListener('click', refresh);
$('device-picker').addEventListener('change', ({ currentTarget }) => chooseDevice(currentTarget.value));
$('pair').addEventListener('submit', (event) => {
  event.preventDefault();
  const next = keyFrom($('pair-input').value);
  if (!next) {
    $('pair-message').textContent = '這不是有效的手機連結。請從電腦上的 pair.html 重新複製。';
    return;
  }
  key = next;
  store.set(STORE_KEY, key);
  load();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  resumedAt = Date.now();
  load();
});
addEventListener('hashchange', () => { key = readKey(); load(); });

$('install').hidden = standalone || !/iPhone|iPad/.test(navigator.userAgent);

if (key) {
  if (data) syncDevicePicker(data);
  render();
  load();
} else showPairing();
setInterval(() => { if (!document.hidden) load(); }, POLL_MS);
