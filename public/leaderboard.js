import { el, svg } from './ui.js';

const API = 'https://leaderboard.javis-ai.com/v1';
const AVATAR = 'https://avatars.githubusercontent.com/u/';
const TIMEOUT_MS = 12_000;
const MESSAGES = { 429: '查詢太頻繁，稍等一下再試。', 503: '排行榜正在更新名次，稍等一下再試。' };

export async function api(path) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(`${API}${path}`, { signal: controller.signal, credentials: 'omit' });
    if (response.ok) return await response.json();
    const { error: code } = await response.json().catch(() => ({}));
    if (code === 'not_ranked') return null;
    throw Object.assign(new Error(MESSAGES[response.status] || `排行榜回報錯誤（${response.status}）。`), { known: true, code });
  } catch (error) {
    throw error.known ? error : new Error('連不上排行榜，請檢查網路。');
  } finally {
    clearTimeout(timer);
  }
}

export const read = (name) => { try { return JSON.parse(localStorage.getItem(name)); } catch { return null; } };
export const write = (name, value) => { try { localStorage.setItem(name, JSON.stringify(value)); } catch { /* 私密瀏覽或空間不足 */ } };

// 排行榜一次最多查 200 人。存 GitHub 的編號，因為帳號名稱可以改，也可能換人用。
const STORE_FOLLOWING = 'tm.rank.following';
export const FOLLOW_LIMIT = 200;
export const following = () => [read(STORE_FOLLOWING)].flat().filter((id) => Number.isSafeInteger(id) && id > 0).slice(0, FOLLOW_LIMIT);

export function toggleFollow(id) {
  const ids = following();
  if (ids.includes(id)) write(STORE_FOLLOWING, ids.filter((other) => other !== id));
  else if (ids.length < FOLLOW_LIMIT) write(STORE_FOLLOWING, [...ids, id]);
}

export const avatarUrl = (id) => `${AVATAR}${id}?s=80&v=4`;

export function moved(places) {
  if (!places) return null;
  return el('span', { className: `move ${places > 0 ? 'up' : 'down'}`, ariaLabel: places > 0 ? `上升 ${places} 名` : `下降 ${-places} 名` },
    places > 0 ? '▲' : '▼', String(Math.abs(places)));
}

export function curve(trend, width, height, className) {
  const ranks = (trend || []).filter((rank) => rank > 0);
  if (ranks.length < 2) return null;
  const [best, worst] = [Math.min(...ranks), Math.max(...ranks)];
  const points = ranks.map((rank, i) => [
    2 + (i / (ranks.length - 1)) * (width - 4),
    3 + (worst === best ? .5 : (rank - best) / (worst - best)) * (height - 6)
  ]);
  const line = `M${points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join('L')}`;
  const [x, y] = points.at(-1);
  return svg('svg', { class: className, viewBox: `0 0 ${width} ${height}`, 'aria-hidden': 'true' },
    svg('path', { d: `${line}V${height}H2Z`, class: 'curve-area' }),
    svg('path', { d: line, class: 'curve-line' }),
    svg('circle', { cx: x, cy: y, r: 2.2, class: 'curve-dot' }));
}
