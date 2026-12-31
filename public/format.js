const trimZeros = (text) => text.replace(/\.?0+$/, '');

export function compact(n) {
  const value = Number(n) || 0;
  if (value < 1e3) return String(Math.round(value));
  const units = [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']];
  let index = units.findIndex(([divisor]) => value >= divisor);
  while (index < units.length) {
    const [divisor, unit] = units[index];
    const scaled = value / divisor;
    const rounded = Number(scaled.toFixed(scaled < 10 ? 2 : scaled < 100 ? 1 : 0));
    if (rounded >= 1000 && index > 0) { index -= 1; continue; }
    return `${trimZeros(String(rounded))}${unit}`;
  }
  return String(Math.round(value));
}

export const exact = (n) => Math.round(n).toLocaleString('en-US');

let rate = 31.5;
let currency = 'USD';
export function setRate(value) { if (value > 0) rate = value; }
export function setCurrency(value) { currency = value === 'TWD' ? 'TWD' : 'USD'; }

function amount(usd, digits) {
  const converted = currency === 'TWD' ? usd * rate : usd;
  const symbol = currency === 'TWD' ? 'NT$' : '$';
  if (currency === 'USD' && usd > 0 && usd < 0.01) return '<$0.01';
  return `${symbol}${converted.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

export function cost(usd) {
  return amount(usd, 2);
}

export function costShort(usd) {
  if (currency === 'USD') return amount(usd, 2);
  const twd = usd * rate;
  return twd >= 1e4 ? `NT$${compact(twd)}` : `NT$${Math.round(twd).toLocaleString('en-US')}`;
}

// 會一路往上跳的數字，小數位數要照最終值決定，跳的時候寬度才不會變來變去。
export function costFull(usd, final = usd) {
  if (currency === 'USD') return amount(usd, 2);
  const digits = final * rate >= 100 ? 0 : 2;
  return amount(usd, digits);
}
