import rangeSync from '../hub/shared/fixedRangeSync.js';
import usage from '../hub/shared/usage.js';

const NAMES = ['yesterday', 'week', 'last7', 'last30'];
const isDay = (name) => /^\d{4}-/.test(name);

// 對應 hub/index.js 的 fixedRangePageKey；那邊沒有匯出，更新 hub/ 時要一起核對。
function pageKey(deviceId, index, page) {
  const prefix = `fixedRangePage:${encodeURIComponent(deviceId)}:`;
  if (index.pageKeys === 'range') {
    const [name, entry] = Object.entries(index.ranges)
      .find(([, range]) => page >= range.firstPage && page < range.firstPage + range.pageCount);
    return `${prefix}range:${name}:${page - entry.firstPage}`;
  }
  return index.pageHashes ? `${prefix}sha256:${index.pageHashes[page]}` : `${prefix}${index.revision}:${page}`;
}

async function readPeriod(storage, deviceId, index, name) {
  const entry = index.ranges[name];
  if (!entry) return null;
  const pages = await Promise.all(Array.from({ length: entry.pageCount }, (_, i) => storage.get(pageKey(deviceId, index, entry.firstPage + i))));
  return pages.every(Array.isArray) ? rangeSync.decodeFixedRangePeriod(index.ranges, pages, name) : null;
}

// 電腦每天的逐筆會話存在 Hub；過去的日子不會變，合併結果留在記憶體，今天的部分由呼叫端補上即時資料。
export async function pastRanges(storage, deviceId, windows, cache) {
  const index = await storage.get(`fixedRanges:${deviceId}`);
  if (!index?.revision) return { revision: '', ranges: {} };
  const key = JSON.stringify([deviceId, index.revision, windows]);
  if (cache.key === key) return cache.value;

  const periods = {};
  const read = (name) => (periods[name] ??= readPeriod(storage, deviceId, index, name));
  // 電腦離線後的日子還沒有資料，當成沒有用量。
  const latest = Object.keys(index.ranges).filter(isDay).sort().at(-1);
  const value = {};
  for (const name of Object.keys(windows)) {
    if (latest) {
      const days = await Promise.all(windows[name].filter((day) => day <= latest).map(read));
      if (days.every(Boolean)) value[name] = { period: usage.mergePeriods(...days), needsToday: name !== 'yesterday' };
    } else {
      const period = await read(name);
      if (period) value[name] = { period, needsToday: false };
    }
  }
  const past = { revision: index.revision, ranges: value };
  Object.assign(cache, { key, value: past });
  return past;
}
