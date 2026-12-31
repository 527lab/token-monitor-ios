import usage from '../hub/shared/usage.js';
import sessionLive from '../hub/shared/sessionLive.js';
import limitProviders from '../hub/shared/limits/providers.js';
import clientCatalog from './clientCatalog.cjs';
import { accountLabels, everyAccount, withPlanLabels } from './limits.js';
import vendors from './vendorPresentation.cjs';
import localModelConfig from './local-models.json' with { type: 'json' };
import { createHostBreakdown, createModelResolver } from './localModels.js';

const TREND_DAYS = 90;
const MAX_SESSIONS = 60;
const MAX_MODELS = 12;
const DAY_MS = 86_400_000;
const HIDDEN_LIMIT_STATUSES = new Set(['disabled', 'notConfigured']);
const PARTS = ['cacheReadTokens', 'cacheWriteTokens', 'outputTokens', 'unclassifiedTokens'];

const num = (value) => Number(value) || 0;
const sum = (rows, key) => rows.reduce((total, row) => total + num(row?.[key]), 0);
const normalizeName = (value) => String(value || '').trim().toLowerCase().split('.')[0];

export function findDevice(devices, wanted) {
  const name = normalizeName(wanted);
  if (!name) return null;
  return devices.find((d) => normalizeName(d.deviceId) === name)
    || devices.find((d) => normalizeName(d.hostname) === name)
    || null;
}

export const deviceName = (device) => String(device.hostname || device.deviceId || '').trim();

// 裝置切換清單；同名的電腦補上裝置 ID 才分得出來。
export function deviceChoices(devices) {
  const names = devices.map(deviceName);
  return devices
    .map((d, i) => ({ id: d.deviceId, name: names.indexOf(names[i]) === names.lastIndexOf(names[i]) ? names[i] : `${names[i]} (${d.deviceId})` }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

const listOf = (target) => (Array.isArray(target) ? target : [target]);
const stamp = (d) => Date.parse(d.receivedAt || d.updatedAt || '') || 0;
// 多台電腦在不同時區時，「今天」以最近回報的那台為準。
const timeZoneOf = (target) => listOf(target).reduce((latest, d) => (stamp(d) > stamp(latest) ? d : latest)).periodWindows?.timeZone;

// 上游合併歷史時，把沒有細項的日子整筆記成「未分類」；還原成單台只有總數的樣子，fillParts 才能用總計補回。
function asBareDay(day) {
  if (day.tokenComponentsAvailable === true || PARTS.slice(0, 3).some((key) => num(day[key]) > 0) || num(day.unclassifiedTokens) < num(day.tokens)) return day;
  const { unclassifiedTokens, ...rest } = day;
  return rest;
}

// 單台沿用電腦上傳的原始歷史；多台交給上游 aggregateHistory 加總，和 Hub 的 /api/history 一致。
function historyOf(list) {
  if (list.length === 1) return list[0].history || {};
  const merged = usage.aggregateHistory(list);
  return { ...merged, daily: merged.daily.map(asBareDay), dailyTotals: merged.dailyTotals || [] };
}

const vendorById = new Map(vendors.VENDOR_PRESENTATION.map((entry) => [entry.id, entry]));

function brandColor(id) {
  const entry = vendorById.get(id);
  if (entry?.widgetInk) return '#c4c9d0';
  return entry?.widgetColor || entry?.color || vendors.DEFAULT_VENDOR_COLOR;
}

const toolStyle = (id) => ({
  name: clientCatalog.CLIENT_LABELS[id] || id,
  icon: vendors.ROW_ICON_MASKS[id] || null,
  color: brandColor(id)
});

function modelStyle(model, resolveModel) {
  const resolved = resolveModel(model);
  const vendor = resolved.vendor || vendors.modelVendorFor(resolved.displayName);
  return { name: resolved.name, icon: vendors.ROW_ICON_MASKS[vendor] || null, color: brandColor(vendor) };
}

function ranked(tokens = {}, costs = {}, style) {
  return Object.keys(tokens)
    .map((id) => ({ ...style(id), tokens: num(tokens[id]), cost: num(costs[id]) }))
    .filter((row) => row.tokens > 0 || row.cost > 0)
    .sort((a, b) => b.tokens - a.tokens);
}

function rankedModels(tokens = {}, costs = {}, resolveModel) {
  const rows = new Map();
  for (const [id, value] of Object.entries(tokens || {})) {
    const style = modelStyle(id, resolveModel);
    const row = rows.get(style.name) || { ...style, tokens: 0, cost: 0 };
    row.tokens += num(value);
    row.cost += num(costs?.[id]);
    rows.set(style.name, row);
  }
  return [...rows.values()]
    .filter((row) => row.tokens > 0 || row.cost > 0)
    .sort((a, b) => b.tokens - a.tokens);
}

function hostBreakdown(tokens, costs, config, resolveModel) {
  const breakdown = createHostBreakdown(tokens, costs, config, resolveModel);
  if (!breakdown) return null;
  for (const host of breakdown.hosts) {
    host.models = host.models.map((model) => {
      const vendor = model.vendor || vendors.modelVendorFor(model.name);
      return { ...model, icon: vendors.ROW_ICON_MASKS[vendor] || null, color: brandColor(vendor) };
    });
  }
  return breakdown;
}

function foldTail(rows) {
  if (rows.length <= MAX_MODELS) return rows;
  const tail = rows.slice(MAX_MODELS - 1);
  return [...rows.slice(0, MAX_MODELS - 1), {
    name: `其他 ${tail.length} 個`, icon: null, color: '#8090a6', tokens: sum(tail, 'tokens'), cost: sum(tail, 'cost')
  }];
}

function tokenParts(row, total) {
  const cacheRead = num(row.cacheReadTokens);
  const cacheWrite = num(row.cacheWriteTokens);
  const output = num(row.outputTokens);
  const unknown = num(row.unclassifiedTokens);
  return { input: Math.max(0, total - cacheRead - cacheWrite - output - unknown), cacheRead, cacheWrite, output, unknown };
}

function sessionViews(sessions, nowMs, resolveModel) {
  return Object.values(sessions || {})
    .sort((a, b) => String(b.lastUsedAt || '').localeCompare(String(a.lastUsedAt || '')))
    .map((s) => {
      const tool = toolStyle(s.client);
      return {
        id: `${s.client}:${s.sessionId}`,
        tool: tool.name,
        icon: tool.icon,
        color: tool.color,
        title: s.title || s.projectLabel || tool.name,
        project: s.projectLabel || '',
        parts: tokenParts(s, num(s.totalTokens)),
        messages: num(s.messageCount),
        lastUsedAt: s.lastUsedAt || null,
        effort: s.reasoningEffort || '',
        context: num(s.contextWindow) > 0 ? Math.round((num(s.contextTokens) / s.contextWindow) * 100) : null,
        model: resolveModel(s.latestModel || Object.entries(s.models || {}).sort((a, b) => b[1] - a[1])[0]?.[0] || '').name,
        state: sessionLive.sessionActivityState(s, nowMs),
        tokens: num(s.totalTokens),
        cost: num(s.costUsd)
      };
    });
}

function workspaceViews(period, sessions, resolveModel) {
  const projects = new Map();
  for (const s of Object.values(sessions || {})) {
    if (!s.projectLabel) continue;
    const project = projects.get(s.projectLabel)
      || { name: s.projectLabel, tokens: 0, cost: 0, clients: {}, models: Object.create(null), parts: tokenParts({}, 0) };
    project.tokens += num(s.totalTokens);
    project.cost += num(s.costUsd);
    project.clients[s.client] = num(project.clients[s.client]) + num(s.totalTokens);
    for (const [model, tokens] of Object.entries(s.models || {})) project.models[model] = num(project.models[model]) + num(tokens);
    for (const [part, tokens] of Object.entries(tokenParts(s, num(s.totalTokens)))) project.parts[part] += tokens;
    projects.set(s.projectLabel, project);
  }
  // 累計期間 hub 不保留逐筆會話，只有專案合計。
  if (!projects.size) {
    for (const p of Object.values(period.projects || {})) {
      projects.set(p.label, { name: p.label, tokens: num(p.tokens), cost: num(p.costUsd), clients: p.clients || {}, models: p.models || {}, parts: null });
    }
  }
  return [...projects.values()]
    .sort((a, b) => b.tokens - a.tokens)
    .map(({ clients, models, ...project }) => ({
      ...project, tools: ranked(clients, {}, toolStyle), models: foldTail(rankedModels(models, {}, resolveModel))
    }));
}

function sessionPart(period, nowMs, resolveModel) {
  const sessions = sessionViews(period.sessions, nowMs, resolveModel);
  return {
    sessionCount: sessions.length,
    running: sessions.filter((s) => s.state === 'running').length,
    sessions: sessions.slice(0, MAX_SESSIONS),
    workspaces: workspaceViews(period, period.sessions, resolveModel)
  };
}

function nativeRange(period, days, nowMs, resolveModel, config) {
  const messages = sum(Object.values(period.sessions || {}), 'messageCount');
  return {
    tokens: num(period.totalTokens),
    cost: num(period.costUsd),
    parts: tokenParts(period, num(period.totalTokens)),
    messages: Math.max(messages, sum(days, 'messages')),
    activeMs: sum(days, 'activeTimeMs'),
    tools: ranked(period.clients, period.clientCosts, toolStyle),
    models: foldTail(rankedModels(period.models, period.modelCosts, resolveModel)),
    hostBreakdown: hostBreakdown(period.models, period.modelCosts, config, resolveModel),
    ...sessionPart(period, nowMs, resolveModel)
  };
}

function addMaps(days, key) {
  const tokens = Object.create(null);
  const costs = Object.create(null);
  for (const day of days) {
    for (const [id, row] of Object.entries(day[key] || {})) {
      tokens[id] = (Object.hasOwn(tokens, id) ? num(tokens[id]) : 0) + num(row.tokens);
      costs[id] = (Object.hasOwn(costs, id) ? num(costs[id]) : 0) + num(row.cost);
    }
  }
  return [tokens, costs];
}

function historyRange(days, resolveModel, config) {
  const tokens = sum(days, 'tokens');
  const totals = Object.fromEntries(
    ['cacheReadTokens', 'cacheWriteTokens', 'outputTokens', 'unclassifiedTokens'].map((key) => [key, sum(days, key)])
  );
  const [models, modelCosts] = addMaps(days, 'perModel');
  return {
    tokens,
    cost: sum(days, 'cost'),
    parts: tokenParts(totals, tokens),
    messages: sum(days, 'messages'),
    activeMs: sum(days, 'activeTimeMs'),
    tools: ranked(...addMaps(days, 'perClient'), toolStyle),
    models: foldTail(rankedModels(models, modelCosts, resolveModel)),
    hostBreakdown: hostBreakdown(models, modelCosts, config, resolveModel),
    sessionCount: 0,
    sessions: null,
    workspaces: null
  };
}

// 電腦清掉舊紀錄後，逐筆會話會少於每日歷史，這時總數以歷史為準。
function pastRange(period, days, nowMs, resolveModel, config) {
  const history = historyRange(days, resolveModel, config);
  if (!period) return history;
  return num(period.totalTokens) >= history.tokens
    ? nativeRange(period, days, nowMs, resolveModel, config)
    : { ...history, ...sessionPart(period, nowMs, resolveModel) };
}

const weekday = (key) => (new Date(`${key}T00:00:00Z`).getUTCDay() + 6) % 7;

function dayKey(nowMs, timeZone) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(nowMs);
  } catch {
    return new Date(nowMs).toISOString().slice(0, 10);
  }
}

const shiftDay = (key, days) => new Date(Date.parse(`${key}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

function pairMap(tokens = {}, costs = {}) {
  return Object.fromEntries(Object.keys(tokens).map((id) => [id, { tokens: num(tokens[id]), cost: num(costs[id]) }]));
}

function recentDays(daily, today, todayKey) {
  const byDate = new Map((daily || []).map((d) => [String(d.date).slice(0, 10), d]));
  const days = Array.from({ length: TREND_DAYS }, (_, i) => {
    const date = shiftDay(todayKey, i - TREND_DAYS + 1);
    return { ...byDate.get(date), date };
  });
  // 歷史資料隔一段時間才上傳一次，今天那格改用即時數字。
  const last = days.at(-1);
  if (num(today.totalTokens) > num(last.tokens)) {
    Object.assign(last, {
      tokens: today.totalTokens,
      cost: today.costUsd,
      cacheReadTokens: today.cacheReadTokens,
      cacheWriteTokens: today.cacheWriteTokens,
      outputTokens: today.outputTokens,
      unclassifiedTokens: today.unclassifiedTokens,
      messages: Math.max(num(last.messages), sum(Object.values(today.sessions || {}), 'messageCount')),
      perClient: pairMap(today.clients, today.clientCosts),
      perModel: pairMap(today.models, today.modelCosts)
    });
  }
  return days;
}

function trendView(days, resolveModel) {
  const styles = { tools: Object.create(null), models: Object.create(null) };
  const compact = (map, group, style) => Object.fromEntries(Object.entries(map || {})
    .filter(([, row]) => num(row.tokens) > 0 || num(row.cost) > 0)
    .map(([id, row]) => {
      styles[group][id] ||= style(id);
      return [id, [num(row.tokens), num(row.cost)]];
    }));
  const compactModels = (map) => {
    const merged = new Map();
    for (const [id, row] of Object.entries(map || {})) {
      const model = resolveModel(id);
      const previous = merged.get(model.name) || { tokens: 0, cost: 0 };
      previous.tokens += num(row.tokens);
      previous.cost += num(row.cost);
      merged.set(model.name, previous);
      styles.models[model.name] ||= modelStyle(id, resolveModel);
    }
    return Object.fromEntries([...merged].map(([id, row]) => [id, [row.tokens, row.cost]]));
  };
  return {
    days: days.map((day) => ({
      date: day.date,
      tokens: num(day.tokens),
      cost: num(day.cost),
      tools: compact(day.perClient, 'tools', toolStyle),
      models: compactModels(day.perModel)
    })),
    styles
  };
}

function limitWindow(window) {
  const metered = window.showMeter !== false && Number.isFinite(window.usedPercent);
  return {
    kind: window.kind,
    label: window.label || '',
    metric: window.metric || null,
    left: metered ? Math.max(0, Math.min(100, 100 - window.usedPercent)) : null,
    amount: window.metric === 'spend' ? window.used : window.remaining,
    currency: window.currency,
    resetsAt: window.resetsAt
  };
}

function limitsView(limits, deviceNames) {
  const { LIMIT_PROVIDER_IDS: ids, LIMIT_PROVIDER_LABELS: labels } = limitProviders;
  // 和電腦版相同：剩最少的排最前面，讀不到的排最後。
  const tightest = (p) => (p.status === 'ok' ? Math.min(100, ...p.windows.map((w) => w.left ?? 100)) : 1000);
  const rows = (limits?.providers || []).filter((p) => !HIDDEN_LIMIT_STATUSES.has(p.status));
  const accounts = accountLabels(rows, deviceNames);
  return rows
    .map((p, i) => ({
      id: p.provider,
      name: labels[p.provider] || p.provider,
      icon: vendors.ROW_ICON_MASKS[p.provider] || null,
      color: brandColor(p.provider),
      plan: p.planLabel || p.accountLabel || '',
      account: accounts[i],
      status: p.status,
      windows: (p.windows || []).map(limitWindow)
    }))
    .sort((a, b) => tightest(a) - tightest(b) || ids.indexOf(a.id) - ids.indexOf(b.id) || a.account.localeCompare(b.account));
}

// 每段期間裡，今天以前的日期。可傳一台或多台電腦。
export function pastWindows(target, nowMs = Date.now()) {
  const todayKey = dayKey(nowMs, timeZoneOf(target));
  const before = (count) => Array.from({ length: count }, (_, i) => shiftDay(todayKey, i - count));
  return {
    yesterday: before(1),
    week: before(weekday(todayKey)),
    last7: before(6),
    last30: before(29),
    month: before(Number(todayKey.slice(8)) - 1)
  };
}

// target 是一台電腦，或「全部裝置」時的電腦陣列；加總都交給上游 aggregateDevices。
export function mobileView(target, name, { staleAfterMs, usdToTwd, leaderboard = '', past = {}, limitPresentation = null, modelConfig = localModelConfig }, nowMs = Date.now()) {
  const list = listOf(target);
  const config = modelConfig;
  const resolveModel = createModelResolver(config);
  const stats = usage.aggregateDevices(list, staleAfterMs, nowMs);
  const { today, month, allTime } = stats.periods;
  const history = historyOf(list);

  const todayKey = dayKey(nowMs, timeZoneOf(list));
  const days = recentDays(history.daily, today, todayKey);
  const since = (from, to = todayKey) => days.filter((d) => d.date >= from && d.date <= to);
  const detailed = (name) => {
    const found = past[name];
    if (!found) return null;
    return found.needsToday ? usage.mergePeriods(found.period, today) : found.period;
  };
  const range = (name, from, to) => pastRange(detailed(name), since(from, to), nowMs, resolveModel, config);
  const { summary } = list.length === 1 ? usage.aggregateHistory(list) : history;

  const monthRange = nativeRange(month, since(`${todayKey.slice(0, 7)}-01`), nowMs, resolveModel, config);
  // 會話太多時，電腦上傳的本月明細會省略一部分，改用逐日資料補齊。
  if (stats.sessionDetailsOmitted?.month > 0 && past.month) Object.assign(monthRange, sessionPart(detailed('month'), nowMs, resolveModel));

  const limits = withPlanLabels(everyAccount(stats.limits, list, staleAfterMs, nowMs), limitPresentation);
  const receivedAt = stats.devices.map((d) => d.receivedAt).filter(Boolean).sort().at(-1) || null;
  const favoriteModel = resolveModel(summary.favoriteModel || '');
  return {
    // 全部裝置時，只要有一台在回報就算在線上。
    device: { name, online: stats.devices.some((d) => !d.stale), receivedAt, count: list.length },
    usdToTwd,
    display: { currency: config.display?.currency === 'TWD' ? 'TWD' : 'USD' },
    hostBreakdownNote: config.hostBreakdownNote || '',
    leaderboard,
    ranges: {
      today: nativeRange(today, since(todayKey), nowMs, resolveModel, config),
      yesterday: range('yesterday', shiftDay(todayKey, -1), shiftDay(todayKey, -1)),
      week: range('week', shiftDay(todayKey, -weekday(todayKey))),
      last7: range('last7', shiftDay(todayKey, -6)),
      last30: range('last30', shiftDay(todayKey, -29)),
      month: monthRange,
      allTime: { ...nativeRange(allTime, [], nowMs, resolveModel, config), messages: num(summary.messages), activeMs: num(summary.activeTimeMs), sessions: null }
    },
    summary: {
      tokens: Math.max(num(summary.totalTokens), num(allTime.totalTokens)),
      cost: Math.max(num(summary.totalCost), num(allTime.costUsd)),
      activeDays: num(summary.activeDays),
      streak: num(summary.currentStreak),
      activeMs: num(summary.activeTimeMs),
      peak: num(summary.peakDayTokens),
      model: favoriteModel.name,
      messages: num(summary.messages)
    },
    trend: trendView(days, resolveModel),
    limits: limitsView(limits, new Map(list.map((d) => [d.deviceId, deviceName(d)]))),
    now: new Date(nowMs).toISOString()
  };
}

const pickRows = (map) => Object.fromEntries(Object.entries(map || {}).map(([id, row]) => [id, { tokens: num(row.tokens), cost: num(row.cost) }]));

function pickModelRows(map, resolveModel) {
  const rows = new Map();
  for (const [id, row] of Object.entries(map || {})) {
    const label = resolveModel(id).name;
    const previous = rows.get(label) || { tokens: 0, cost: 0 };
    previous.tokens += num(row.tokens);
    previous.cost += num(row.cost);
    rows.set(label, previous);
  }
  return Object.fromEntries(rows);
}

function recapDay(day, resolveModel) {
  const { date, tokens, cost, messages, activeTimeMs, unpricedTokens, cacheReadTokens, cacheWriteTokens, outputTokens,
    unclassifiedTokens, tokenComponentsAvailable } = day;
  return {
    date, tokens, cost, messages, activeTimeMs, unpricedTokens, cacheReadTokens, cacheWriteTokens, outputTokens,
    unclassifiedTokens, tokenComponentsAvailable, perClient: pickRows(day.perClient), perModel: pickModelRows(day.perModel, resolveModel)
  };
}

// 子代理併入主會話，和電腦版一樣只算一個。
function recapSessions(period) {
  const all = Object.values(period.sessions || {});
  const roots = new Map(all.filter((s) => !s.parentSessionId).map((s) => [`${s.client}:${s.sessionId}`, {
    client: s.client, title: s.title || s.projectLabel || '', projectLabel: s.projectLabel || '', startedAt: s.startedAt, lastUsedAt: s.lastUsedAt,
    totalTokens: num(s.totalTokens), costUsd: num(s.costUsd), subagentCount: 0,
    ...(s.sessionKind === 'background-review' ? { groupKind: 'background-review' } : {})
  }]));
  for (const s of all.filter((child) => child.parentSessionId)) {
    const root = roots.get(`${s.parentClient || s.client}:${s.parentSessionId}`);
    if (!root) continue;
    root.totalTokens += num(s.totalTokens);
    root.costUsd += num(s.costUsd);
    root.subagentCount += 1;
  }
  return [...roots.values()];
}

// Hub 只保留本月的會話，更早的用專案合計補上差額；標成自動執行，回顧就不會把它當成一個會話。
function earlierProjects(allTime, sessions, lastUsedAt) {
  const known = new Map();
  for (const s of sessions) {
    const key = s.projectLabel.toLowerCase();
    const sum = known.get(key) || { tokens: 0, cost: 0 };
    known.set(key, { tokens: sum.tokens + s.totalTokens, cost: sum.cost + s.costUsd });
  }
  return Object.values(allTime.projects || {}).flatMap((p) => {
    const sum = known.get(p.label.toLowerCase()) || { tokens: 0, cost: 0 };
    const totalTokens = num(p.tokens) - sum.tokens;
    if (totalTokens <= 0) return [];
    return [{ client: '', projectLabel: p.label, totalTokens, costUsd: Math.max(0, num(p.costUsd) - sum.cost), lastUsedAt, groupKind: 'background-review' }];
  });
}

const yearsOf = (dates) => new Set(dates.map((date) => date.slice(0, 4)));

// 電腦只上傳最近 30 天的寫出與快取細項。更早那段的總量，等於總計減掉這 30 天，再照每天用量攤回去。
// 更早的日子跨兩個年份時，攤出來會混到別年，就不補。
function fillParts(daily, allTime) {
  const bare = new Set(daily.filter((d) => num(d.tokens) > 0 && d.tokenComponentsAvailable !== true && !PARTS.some((key) => num(d[key]) > 0)));
  if (yearsOf([...bare].map((d) => d.date)).size !== 1) return daily;
  const known = daily.filter((d) => !bare.has(d));
  const left = Object.fromEntries(PARTS.map((key) => [key, Math.max(0, num(allTime[key]) - sum(known, key))]));
  const tokens = Math.max(num(allTime.totalTokens) - sum(known, 'tokens'), Object.values(left).reduce((a, b) => a + b, 0));
  // 總計涵蓋不到大部分的舊用量時，比例不可信。
  if (tokens < sum([...bare], 'tokens') * .8) return daily;
  return daily.map((d) => (bare.has(d) ? { ...d, ...Object.fromEntries(PARTS.map((key) => [key, Math.round(d.tokens * left[key] / tokens)])) } : d));
}

export function recapView(target, { staleAfterMs, usdToTwd, modelConfig = localModelConfig }, nowMs = Date.now()) {
  const list = listOf(target);
  const resolveModel = createModelResolver(modelConfig);
  const { today, month, allTime } = usage.aggregateDevices(list, staleAfterMs, nowMs).periods;
  const todayKey = dayKey(nowMs, timeZoneOf(list));
  const history = historyOf(list);
  const live = recentDays(history.daily, today, todayKey).at(-1);
  const daily = (history.daily || []).filter((d) => String(d.date).slice(0, 10) !== todayKey);
  if (num(live.tokens) > 0) daily.push(live);

  const sessions = recapSessions(month);
  const before = [...daily, ...(history.dailyTotals || [])]
    .filter((d) => num(d.tokens) > 0 && String(d.date).slice(0, 7) < todayKey.slice(0, 7))
    .map((d) => String(d.date).slice(0, 10)).sort();
  const earlier = yearsOf(before).size <= 1 ? earlierProjects(allTime, sessions, `${before.at(-1) || todayKey}T04:00:00Z`) : [];
  const toolIds = new Set(daily.flatMap((d) => Object.keys(d.perClient || {})));
  const historySummary = history.summary || {};
  return {
    todayKey,
    usdToTwd,
    display: { currency: modelConfig.display?.currency === 'TWD' ? 'TWD' : 'USD' },
    history: {
      daily: fillParts(daily, allTime).map((day) => recapDay(day, resolveModel)),
      dailyTotals: (history.dailyTotals || []).filter((d) => String(d.date).slice(0, 10) !== todayKey)
        .map((day) => ({ ...day, perClient: pickRows(day.perClient), perModel: pickModelRows(day.perModel, resolveModel) })),
      monthly: (history.monthly || []).map((m) => ({ month: m.month, tokens: m.tokens, cost: m.cost, unpricedTokens: m.unpricedTokens, perClient: pickRows(m.perClient), perModel: pickModelRows(m.perModel, resolveModel) })),
      summary: { ...historySummary, favoriteModel: resolveModel(historySummary.favoriteModel || '').name }
    },
    sessions: [...sessions, ...earlier],
    partial: num(allTime.totalTokens) > num(month.totalTokens),
    tools: Object.fromEntries([...toolIds].map((id) => [id, { name: toolStyle(id).name, icon: toolStyle(id).icon, color: vendorById.get(id)?.color || vendors.DEFAULT_VENDOR_COLOR }]))
  };
}
