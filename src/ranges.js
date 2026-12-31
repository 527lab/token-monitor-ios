import rangeSync from '../hub/shared/fixedRangeSync.js';
import usage from '../hub/shared/usage.js';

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

function mergeRange(found) {
  if (!found.length) return null;
  // 新舊格式混用時，舊格式已含今天，再補今天會重複算；退回每日合計比較安全。
  if (new Set(found.map((entry) => entry.needsToday)).size > 1) return null;
  const period = found.length === 1 ? found[0].period : usage.mergePeriods(...found.map((entry) => entry.period));
  return { period, needsToday: found[0].needsToday };
}

// 全部裝置：每台各自讀取（各有快取），再用上游的 mergePeriods 加總；沒上傳的電腦由每日合計補足總數。
export async function mergedPastRanges(storage, deviceIds, windows, cache) {
  cache.devices ??= new Map();
  const parts = await Promise.all(deviceIds.map((id) => {
    if (!cache.devices.has(id)) cache.devices.set(id, {});
    return pastRanges(storage, id, windows, cache.devices.get(id));
  }));
  const revision = parts.map((part) => part.revision).join(',');
  const key = JSON.stringify([deviceIds, revision, windows]);
  if (cache.merged?.key === key) return cache.merged.value;

  const ranges = {};
  for (const name of Object.keys(windows)) {
    const merged = mergeRange(parts.map((part) => part.ranges[name]).filter(Boolean));
    if (merged) ranges[name] = merged;
  }
  const value = { revision, ranges };
  cache.merged = { key, value };
  return value;
}
