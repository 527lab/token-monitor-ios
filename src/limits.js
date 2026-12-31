import limitCore from '../hub/shared/limits/core.js';

const HIDDEN = new Set(['disabled', 'notConfigured']);
const emailOf = (row) => String(row?.accountEmail || '').trim().toLowerCase();

// 上游把「金鑰只在本機有效」的供應商跨裝置收成一列，因為同一帳號在兩台電腦的金鑰不同。
// 兩台電腦登入的 email 不同時，那其實是兩個帳號，這裡把被收掉的補回來；分不出來的維持上游做法。
export function everyAccount(aggregate, devices, staleAfterMs, nowMs = Date.now()) {
  if (!aggregate || devices.length < 2) return aggregate;
  const shown = new Map();
  for (const row of aggregate.providers || []) {
    if (HIDDEN.has(row.status)) continue;
    const known = shown.has(row.provider) ? shown.get(row.provider) : new Set();
    const email = emailOf(row);
    // 有一列沒有 email 就無法確定是不是同一個帳號，整個供應商不補。
    shown.set(row.provider, known && email ? known.add(email) : null);
  }
  const extra = [];
  for (const device of devices) {
    for (const row of limitCore.aggregateLimits([device], staleAfterMs, nowMs).providers) {
      const known = shown.get(row.provider);
      const email = emailOf(row);
      if (!known || !email || known.has(email) || row.stale || HIDDEN.has(row.status)) continue;
      known.add(email);
      extra.push(row);
    }
  }
  return extra.length ? { ...aggregate, providers: [...aggregate.providers, ...extra] } : aggregate;
}

// 套用電腦版「帳號顯示名稱」裡手動設定的方案名稱，和 Hub 的 /api/stats 一樣。
export function withPlanLabels(limits, presentation) {
  if (!limits || !presentation) return limits;
  return limitCore.projectLimitPlanLabels({ limits, devices: [] }, presentation).limits;
}

// 只露出足以分辨帳號的部分，完整 email 不離開 Hub。
export function maskEmail(email) {
  const [local, domain, ...rest] = String(email || '').trim().split('@');
  if (!local || !domain || rest.length) return '';
  return `${local.slice(0, local.length > 2 ? 2 : 1)}…@${domain}`;
}

// 同一供應商有好幾列時才加上帳號標示：先用遮住的 email，再用來源電腦，最後編號。
export function accountLabels(rows, deviceNames = new Map()) {
  const count = new Map();
  for (const row of rows) count.set(row.provider, (count.get(row.provider) || 0) + 1);
  const used = new Map();
  return rows.map((row) => {
    if (count.get(row.provider) < 2) return '';
    const base = maskEmail(row.accountEmail) || deviceNames.get(row.sourceDeviceId) || '帳號';
    const key = `${row.provider}\n${base}`;
    const seen = (used.get(key) || 0) + 1;
    used.set(key, seen);
    return seen > 1 || base === '帳號' ? `${base} ${seen}` : base;
  });
}
