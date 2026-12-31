const SOURCES = [
  'https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.json',
  'https://latest.currency-api.pages.dev/v1/currencies/usd.json'
];
const STORAGE_KEY = 'mobile:usd-twd';
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const FALLBACK_RATE = 31.5;

async function fetchRate() {
  for (const url of SOURCES) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
      const rate = Number((await response.json())?.usd?.twd);
      if (response.ok && rate > 10 && rate < 100) return rate;
    } catch { /* 換下一個來源 */ }
  }
  return null;
}

// 來源和備援匯率與電腦版相同，兩邊金額才會一致。
export async function usdToTwd(storage, nowMs = Date.now()) {
  const saved = await storage.get(STORAGE_KEY);
  if (saved && nowMs - saved.at < MAX_AGE_MS) return saved.rate;
  const fresh = await fetchRate();
  const rate = fresh ?? saved?.rate ?? FALLBACK_RATE;
  // 抓不到時一小時後再試，不要每次開 App 都卡在等匯率。
  await storage.put(STORAGE_KEY, { rate, at: fresh ? nowMs : nowMs - MAX_AGE_MS + 3_600_000 });
  return rate;
}
