import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import rangeSync from '../hub/shared/fixedRangeSync.js';
import { HubDO } from '../src/index.js';
import { FALLBACK_RATE, usdToTwd } from '../src/exchange.js';
import { createModelResolver } from '../src/localModels.js';
import { pastRanges } from '../src/ranges.js';
import vendors from '../src/vendorPresentation.cjs';
import { findDevice, mobileView, pastWindows, recapView } from '../src/view.js';
import { compact, cost, costFull, costShort, setCurrency, setRate } from '../public/format.js';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

const KEY = 'k'.repeat(64);
const NOW = Date.parse('2026-12-30T07:00:00Z');

function device(overrides = {}) {
  return {
    deviceId: 'my-pc',
    hostname: 'my-pc',
    updatedAt: new Date(NOW).toISOString(),
    receivedAt: new Date(NOW).toISOString(),
    periodWindows: {
      timeZone: 'Etc/GMT-8',
      today: { key: '2026-12-30', endsAt: '2026-12-30T16:00:00Z' },
      month: { key: '2026-12', endsAt: '2026-12-31T16:00:00Z' }
    },
    periods: {
      today: { totalTokens: 1000, costUsd: 1, cacheReadTokens: 600, outputTokens: 100, clients: { claude: 1000 }, clientCosts: { claude: 1 } },
      month: { totalTokens: 5000, costUsd: 5 },
      allTime: { totalTokens: 9000, costUsd: 9 }
    },
    history: { daily: [{ date: '2026-12-29', tokens: 700, cost: 0.7 }, { date: '2026-12-30', tokens: 200, cost: 0.2 }] },
    limits: {
      providers: [
        { provider: 'antigravity', status: 'unauthorized', windows: [] },
        { provider: 'claude', status: 'ok', accountEmail: 'me@example.com', accountKey: 'sha256:abc', windows: [{ kind: 'session', usedPercent: 40 }] },
        { provider: 'cursor', status: 'notConfigured', windows: [] }
      ]
    },
    ...overrides
  };
}

function hub(devices, env = { MOBILE_KEY: KEY, MOBILE_DEVICE: 'MY-PC', TOKEN_MONITOR_SECRET: 'hub-secret' }) {
  const stored = new Map(devices.map((d) => [`dev:${d.deviceId}`, d]));
  return new HubDO({
    storage: {
      get: async (key) => stored.get(key),
      put: async (key, value) => { stored.set(key, value); },
      delete: async (key) => stored.delete(key),
      list: async ({ prefix }) => new Map([...stored].filter(([key]) => key.startsWith(prefix)))
    }
  }, env);
}

const request = (path, key, init = {}) => new Request(`https://hub.test${path}`, {
  ...init, headers: key ? { authorization: `Bearer ${key}` } : {}
});

test('手機金鑰只能讀 /mobile/data', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ usd: { twd: 31.2 } }));
  const instance = hub([device()]);
  assert.equal((await instance.fetch(request('/mobile/data', KEY))).status, 200);
  assert.equal((await instance.fetch(request('/mobile/data'))).status, 401);
  assert.equal((await instance.fetch(request('/mobile/data', 'hub-secret'))).status, 401);
  assert.equal((await instance.fetch(request('/mobile/data', KEY, { method: 'POST' }))).status, 405);
  assert.equal((await instance.fetch(request('/mobile/recap', KEY))).status, 200);
  assert.equal((await instance.fetch(request('/mobile/recap'))).status, 401);
  assert.equal((await instance.fetch(request('/mobile/recap', 'hub-secret'))).status, 401);
  assert.equal((await instance.fetch(request('/mobile/recap', KEY, { method: 'POST' }))).status, 405);
  assert.equal((await instance.fetch(request('/api/stats', KEY))).status, 401);
  assert.equal((await instance.fetch(request('/api/devices/my-pc', KEY, { method: 'DELETE' }))).status, 401);
});

test('沒設定手機金鑰時一律拒絕', async () => {
  const instance = hub([device()], { MOBILE_DEVICE: 'MY-PC', TOKEN_MONITOR_SECRET: 'hub-secret' });
  assert.equal((await instance.fetch(request('/mobile/data'))).status, 503);
  assert.equal((await instance.fetch(request('/mobile/recap'))).status, 503);
});

test('只找指定的電腦', async () => {
  const other = device({ deviceId: 'laptop', hostname: 'laptop' });
  assert.equal(findDevice([other, device()], 'MY-PC').deviceId, 'my-pc');
  assert.equal(findDevice([device({ deviceId: 'x1', hostname: 'My-PC.local' })], 'MY-PC').deviceId, 'x1');
  assert.equal(findDevice([other], 'MY-PC'), null);
  assert.equal(findDevice([other], ''), null);
  const response = await hub([other]).fetch(request('/mobile/data', KEY));
  assert.equal(response.status, 404);
  assert.deepEqual((await response.json()).available, ['laptop']);
});

test('Worker 使用本地模型設定並把 USD 與主機明細送到手機', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ usd: { twd: 31.2 } }));
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const base = device();
  const data = device({
    periods: {
      ...base.periods,
      today: {
        ...base.periods.today,
        models: { local: 5, 'vision-review': 3, 'muse-glimmer-1.5-30b@cmrdb': 4, 'qwen38-27b-uncensored': 2 },
        modelCosts: { local: 0.1, 'vision-review': 0.1, 'muse-glimmer-1.5-30b@cmrdb': 0.1, 'qwen38-27b-uncensored': 0.1 }
      }
    }
  });
  const response = await hub([data]).fetch(request('/mobile/data', KEY));
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.display.currency, 'USD');
  assert.match(body.hostBreakdownNote, /未標示提供主機/);
  const rows = body.ranges.today.models;
  assert.ok(rows.some(({ name }) => name === 'Muse Glimmer 1.5 30B'));
  assert.ok(rows.some(({ name }) => name === 'Muse Glimmer 1.5 30B · CMRDB'));
  assert.ok(rows.some(({ name }) => name === 'Qwen 3.8 27B（舊紀錄）'));
  assert.deepEqual(body.ranges.today.hostBreakdown.hosts.map(({ name, tokens }) => [name, tokens]), [
    ['主機（RTX 5080）', 0], ['CMRDB', 4], ['未標示提供主機', 10]
  ]);
});

test('MOBILE_DEVICE 留空或 all 時加總全部裝置，且回傳可動態切換的清單', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ usd: { twd: 31.2 } }));
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const first = device();
  const secondBase = device();
  const second = device({
    deviceId: 'laptop',
    hostname: 'laptop',
    periods: {
      ...secondBase.periods,
      today: { ...secondBase.periods.today, totalTokens: 2500 }
    }
  });
  for (const setting of ['', 'all']) {
    const response = await hub([first, second], { MOBILE_KEY: KEY, MOBILE_DEVICE: setting, TOKEN_MONITOR_SECRET: 'hub-secret' })
      .fetch(request('/mobile/data', KEY));
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.selected, 'all');
    assert.equal(body.ranges.today.tokens, 3500);
    assert.deepEqual(body.devices, [{ id: 'laptop', name: 'laptop' }, { id: 'my-pc', name: 'my-pc' }]);
  }
});

test('?device 可切換單台或全部裝置，未知裝置明確回報', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ usd: { twd: 31.2 } }));
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const first = device();
  const secondBase = device();
  const second = device({
    deviceId: 'laptop',
    hostname: 'laptop',
    periods: {
      ...secondBase.periods,
      today: { ...secondBase.periods.today, totalTokens: 2500 }
    }
  });
  const instance = hub([first, second]);
  const one = await (await instance.fetch(request('/mobile/data?device=laptop', KEY))).json();
  assert.equal(one.selected, 'laptop');
  assert.equal(one.device.name, 'laptop');
  assert.equal(one.ranges.today.tokens, 2500);

  const allData = await (await instance.fetch(request('/mobile/data?device=all', KEY))).json();
  assert.equal(allData.selected, 'all');
  assert.equal(allData.ranges.today.tokens, 3500);
  const all = await (await instance.fetch(request('/mobile/recap?device=all', KEY))).json();
  assert.equal(all.selected, 'all');
  const recapOne = await (await instance.fetch(request('/mobile/recap?device=my-pc', KEY))).json();
  assert.equal(recapOne.selected, 'my-pc');

  const missing = await instance.fetch(request('/mobile/data?device=gone', KEY));
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).error, 'device_not_found');
});

test('全部裝置時同一供應商的不同帳號都有遮罩後的識別名稱', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ usd: { twd: 31.2 } }));
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const accountDevice = (id, hostname, email) => device({
    deviceId: id,
    hostname,
    limits: {
      providers: [{
        provider: 'claude',
        status: 'ok',
        accountEmail: email,
        windows: [{ kind: 'session', usedPercent: 40 }]
      }]
    }
  });
  const response = await hub([
    accountDevice('pc-a', 'PC A', 'alice@example.com'),
    accountDevice('pc-b', 'PC B', 'bob@example.com')
  ], { MOBILE_KEY: KEY, MOBILE_DEVICE: 'all', TOKEN_MONITOR_SECRET: 'hub-secret' }).fetch(request('/mobile/data', KEY));
  const { limits } = await response.json();
  const claude = limits.filter(({ id }) => id === 'claude');
  assert.equal(claude.length, 2);
  assert.ok(claude.every(({ account }) => account));
  assert.notEqual(claude[0].account, claude[1].account);
  assert.doesNotMatch(JSON.stringify(claude), /alice@example|bob@example/);
});

const view = (d = device(), now = NOW) => mobileView(d, 'MY-PC', { staleAfterMs: 600000, usdToTwd: 31.5 }, now);

test('Token 使用 K、M、B，並在四捨五入跨級時進位', () => {
  assert.equal(compact(999), '999');
  assert.equal(compact(999.6), '1K');
  assert.equal(compact(9996), '10K');
  assert.equal(compact(10000), '10K');
  assert.equal(compact(20000), '20K');
  assert.equal(compact(100000), '100K');
  assert.equal(compact(500000), '500K');
  assert.equal(compact(10000000), '10M');
  assert.equal(compact(100000000), '100M');
  assert.equal(compact(1000), '1K');
  assert.equal(compact(1500), '1.5K');
  assert.equal(compact(999999), '1M');
  assert.equal(compact(21000000), '21M');
  assert.equal(compact(8400000000), '8.4B');
});

test('金額預設為美元並保留 cents，台幣仍可設定', () => {
  setRate(31.5);
  setCurrency('USD');
  assert.equal(cost(0), '$0.00');
  assert.equal(cost(0.2), '$0.20');
  assert.equal(costShort(1234.5), '$1,234.50');
  assert.equal(costFull(12.34), '$12.34');
  assert.equal(cost(0.001), '<$0.01');
  setCurrency('TWD');
  assert.equal(cost(1), 'NT$31.50');
  assert.equal(costShort(1), 'NT$32');
  assert.equal(costShort(10000 / 31.5), 'NT$10K');
  assert.equal(costShort(100000 / 31.5), 'NT$100K');
  setCurrency('USD');
});

test('local model resolver uses exact entries first, longest suffix, and own keys only', () => {
  const config = {
    hosts: { short: { name: 'Short host' }, long: { name: 'Long host' } },
    hostSuffixes: [{ suffix: '-x', host: 'short' }, { suffix: '-long-x', host: 'long' }],
    models: JSON.parse('{"known":{"displayName":"Friendly","host":null,"vendor":"muse"},"known-long-x":{"displayName":"Exact","host":null,"vendor":"qwen"},"__proto__":{"displayName":"Own prototype key","host":null,"vendor":"muse"}}')
  };
  const resolve = createModelResolver(config);
  assert.deepEqual(resolve('known-long-x'), {
    id: 'known-long-x', displayName: 'Exact', name: 'Exact', vendor: 'qwen', host: null, local: true
  });
  assert.equal(resolve('unknown-long-x').name, 'unknown · Long host');
  assert.equal(resolve('unknown-long-x').host, 'long');
  assert.equal(resolve('known-x').name, 'Friendly · Short host');
  assert.equal(resolve('__proto__').local, true);
  assert.equal(resolve('toString').local, false);
  assert.deepEqual(resolve('cloud-model'), {
    id: 'cloud-model', displayName: 'cloud-model', name: 'cloud-model', vendor: null, host: null, local: false
  });
});

test('自訂模型設定同時改寫歸因名稱並保留完整主機用量', () => {
  const modelConfig = {
    display: { currency: 'USD' },
    hosts: { one: { name: 'Host One', color: '#123456' }, two: { name: 'Host Two', color: '#654321' } },
    unknownHost: { name: 'No host recorded', color: '#8090a6' },
    hostSuffixes: [{ suffix: '@two', host: 'two' }],
    models: {
      alias: { displayName: 'Shared', host: null, vendor: 'muse' },
      'alias:other': { displayName: 'Shared', host: null, vendor: 'muse' },
      explicit: { displayName: 'Pinned', host: 'one', vendor: 'muse' }
    }
  };
  const base = device();
  base.periods.today = {
    ...base.periods.today,
    totalTokens: 100,
    costUsd: 4,
    models: { alias: 10, 'alias:other': 20, explicit: 30, 'unknown@two': 40, 'cloud-model': 50 },
    modelCosts: { alias: 1, 'alias:other': 1, explicit: 1, 'unknown@two': 1, 'cloud-model': 1 },
    sessions: {
      'claude:detail': {
        client: 'claude', sessionId: 'detail', projectLabel: 'project', totalTokens: 50, costUsd: 1,
        models: { alias: 50 }, latestModel: 'alias', lastUsedAt: '2026-12-30T06:00:00Z'
      }
    }
  };
  base.history = { daily: [{
    date: '2026-12-29', tokens: 140, cost: 5,
    perModel: Object.fromEntries(Array.from({ length: 14 }, (_, i) => [`history-${i}`, { tokens: 10, cost: 0.1 }]))
  }] };
  for (let i = 0; i < 14; i += 1) modelConfig.models[`history-${i}`] = { displayName: `History ${i}`, host: 'one', vendor: 'muse' };

  const result = mobileView(base, 'MY-PC', {
    staleAfterMs: 600000, usdToTwd: 31.5, modelConfig
  }, NOW);
  const today = result.ranges.today;
  assert.deepEqual(Object.fromEntries(today.models.map(({ name, tokens }) => [name, tokens])), {
    'Shared': 30, 'Pinned · Host One': 30, 'unknown · Host Two': 40, 'cloud-model': 50
  });
  assert.equal(today.models.find(({ name }) => name === 'Shared').tokens, 30);
  assert.equal(today.hostBreakdown.tokens, 100);
  assert.deepEqual(today.hostBreakdown.hosts.map(({ name, tokens }) => [name, tokens]), [
    ['Host One', 30], ['Host Two', 40], ['No host recorded', 30]
  ]);
  assert.equal(today.hostBreakdown.hosts[0].models[0].name, 'Pinned');
  assert.equal(today.hostBreakdown.hosts[2].models[0].name, 'Shared');
  assert.equal(today.sessions[0].model, 'Shared');
  assert.equal(today.workspaces[0].models[0].name, 'Shared');
  assert.ok(result.trend.styles.models.Shared);

  const yesterday = result.ranges.yesterday;
  assert.equal(yesterday.models.length, 12);
  assert.equal(yesterday.hostBreakdown.tokens, 140);
  assert.equal(yesterday.hostBreakdown.hosts[0].models.length, 14);
  const recap = recapView(base, { staleAfterMs: 600000, usdToTwd: 31.5, modelConfig }, NOW);
  const recapDay = recap.history.daily.find(({ date }) => date === '2026-12-29');
  assert.ok(Object.hasOwn(recapDay.perModel, 'History 0 · Host One'));
});

test('回傳內容不含帳號識別，未設定的額度不顯示，有問題的排後面', () => {
  const result = view();
  assert.doesNotMatch(JSON.stringify(result), /me@example|sha256/);
  assert.deepEqual(result.limits.map((l) => l.name), ['Claude', 'Antigravity']);
  assert.equal(result.limits[0].windows[0].left, 60);
  assert.deepEqual(result.ranges.today.parts, { input: 300, output: 100, cacheRead: 600, cacheWrite: 0, unknown: 0 });
});

test('趨勢的今天用即時數字，跨日後今日歸零', () => {
  const live = view();
  assert.equal(live.trend.days.length, 90);
  assert.equal(live.trend.days.at(-1).date, '2026-12-30');
  assert.deepEqual(live.trend.days.at(-1).tools, { claude: [1000, 1] });

  const nextDay = view(device(), Date.parse('2026-12-30T17:00:00Z'));
  assert.equal(nextDay.ranges.today.tokens, 0);
  assert.equal(nextDay.ranges.month.tokens, 5000);
  assert.equal(nextDay.device.online, false);
  assert.equal(nextDay.trend.days.at(-1).date, '2026-12-31');
});

test('昨日、本週、7 天、30 天由每日歷史加總，週一為一週開始', () => {
  const daily = ['2026-12-20', '2026-12-27', '2026-12-28', '2026-12-29'].map((date, i) => ({ date, tokens: 10 ** i, cost: 1 }));
  const { ranges } = view(device({ history: { daily } }));
  assert.equal(ranges.yesterday.tokens, 1000);
  assert.equal(ranges.week.tokens, 100 + 1000 + 1000);
  assert.equal(ranges.last7.tokens, 10 + 100 + 1000 + 1000);
  assert.equal(ranges.last30.tokens, 1 + 10 + 100 + 1000 + 1000);
});

test('會話依最近使用排序，工作區依用量排序', () => {
  const session = (id, projectLabel, totalTokens, minute) => [`claude:${id}`, {
    client: 'claude', sessionId: id, projectLabel, totalTokens, costUsd: 1, models: { 'claude-opus-5-6': totalTokens }, lastUsedAt: `2026-12-30T05:${minute}:00Z`
  }];
  const base = device();
  base.periods.today.sessions = Object.fromEntries([session('a', 'src', 700, 10), session('b', 'User', 200, 30), session('c', 'src', 100, 20)]);
  const { today, yesterday } = view(base).ranges;
  assert.deepEqual(today.sessions.map((s) => s.tokens), [200, 100, 700]);
  assert.deepEqual(today.workspaces.map((w) => [w.name, w.tokens]), [['src', 800], ['User', 200]]);
  assert.equal(yesterday.sessions, null);
});

test('本月逐日會話補齊時解析模型名稱', () => {
  const base = device({ sessionDetailsOmitted: { month: 1 } });
  const monthlySession = {
    client: 'claude', sessionId: 'month', projectLabel: 'src', totalTokens: 50, costUsd: 1,
    models: { local: 50 }, latestModel: 'local', lastUsedAt: '2026-12-30T05:00:00Z'
  };
  const { month } = mobileView(base, 'MY-PC', {
    staleAfterMs: 600000,
    usdToTwd: 31.5,
    past: { month: { period: { sessions: { 'claude:month': monthlySession } }, needsToday: false } }
  }, NOW).ranges;

  assert.equal(month.sessions[0].model, 'Muse Glimmer 1.5 30B');
  assert.equal(month.workspaces[0].models[0].name, 'Muse Glimmer 1.5 30B');
});

test('抓不到匯率時用備援值，且不會每次都重抓', async (t) => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => { calls += 1; throw new Error('offline'); });
  const saved = new Map();
  const storage = { get: async (k) => saved.get(k), put: async (k, v) => { saved.set(k, v); } };
  assert.equal(await usdToTwd(storage, NOW), FALLBACK_RATE);
  const first = calls;
  assert.equal(await usdToTwd(storage, NOW + 60_000), FALLBACK_RATE);
  assert.equal(calls, first);
});

test('回顧：早於本月的專案用量補差額，且不算成會話', () => {
  const base = device();
  base.periods.month.sessions = {
    'claude:a': { client: 'claude', sessionId: 'a', projectLabel: 'src', totalTokens: 700, costUsd: 1, startedAt: '2026-12-30T05:00:00Z', lastUsedAt: '2026-12-30T05:10:00Z' },
    'claude:b': { client: 'claude', sessionId: 'b', parentSessionId: 'a', totalTokens: 300, costUsd: 1, lastUsedAt: '2026-12-30T05:12:00Z' }
  };
  base.periods.allTime.projects = { src: { label: 'src', tokens: 5000, costUsd: 5, clients: { claude: 5000 } } };
  const recap = recapView(base, { staleAfterMs: 600000, usdToTwd: 31.5 }, NOW);
  const [main, earlier] = recap.sessions;
  assert.deepEqual([main.totalTokens, main.subagentCount], [1000, 1]);
  assert.deepEqual([earlier.totalTokens, earlier.groupKind], [4000, 'background-review']);
  assert.equal(recap.history.daily.at(-1).tokens, 1000);
  assert.doesNotMatch(JSON.stringify(recap), /me@example|sha256/);
});

const SECRET = 'hub-secret';
const post = (instance, path, method, body) => instance.fetch(new Request(`https://hub.test${path}`, {
  method, headers: { authorization: `Bearer ${SECRET}`, 'content-type': 'application/json' }, body: JSON.stringify(body)
}));

const session = (id, project, tokens) => ({
  client: 'claude', sessionId: id, projectLabel: project, totalTokens: tokens, costUsd: 1, models: { 'claude-opus-5-6': tokens }, messageCount: 2, lastUsedAt: '2026-12-29T03:00:00Z'
});

const dayPeriod = (sessions) => {
  const totalTokens = sessions.reduce((sum, s) => sum + s.totalTokens, 0);
  return { totalTokens, costUsd: sessions.length, clients: { claude: totalTokens }, models: { 'claude-opus-5-6': totalTokens }, sessions: Object.fromEntries(sessions.map((s) => [`claude:${s.sessionId}`, s])) };
};

test('昨日到 30 天：用電腦上傳的逐日會話組出工作區，今天的部分用即時資料', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ usd: { twd: 31.2 } }));
  const instance = hub([]);
  const now = Date.now();
  const today = new Date(now + 8 * 3_600_000).toISOString().slice(0, 10);
  const day = (offset) => new Date(Date.parse(`${today}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
  const updatedAt = new Date(now).toISOString();
  const record = {
    deviceId: 'my-pc', hostname: 'my-pc', updatedAt, projectsEnabled: true, trackedClients: ['claude'],
    periodWindows: { timeZone: 'Etc/GMT-8', today: { key: today, endsAt: new Date(now + 86_400_000).toISOString() }, month: { key: today.slice(0, 7), endsAt: new Date(now + 40 * 86_400_000).toISOString() } },
    today: dayPeriod([session('live', 'src', 50)]), month: dayPeriod([]), allTime: dayPeriod([]), history: { daily: [] }
  };
  assert.equal((await post(instance, '/api/ingest', 'POST', record)).status, 200);

  const dailySessionPeriods = Object.fromEntries(Array.from({ length: 31 }, (_, i) => [day(i - 30), dayPeriod([])]));
  dailySessionPeriods[day(-1)] = dayPeriod([session('y', 'src', 700), session('z', 'docs', 300)]);
  dailySessionPeriods[day(-20)] = dayPeriod([session('old', 'docs', 4000)]);
  dailySessionPeriods[today] = dayPeriod([session('live', 'src', 10)]);
  const { ranges, pages } = rangeSync.encodeFixedRangeSnapshot({ dailySessionPeriods }, { maxPageBytes: 500 });
  const revision = crypto.randomUUID();
  for (const [page, rows] of pages.entries()) {
    const upload = await post(instance, '/api/fixed-ranges?deviceId=my-pc', 'PUT', { page, revision, observedAt: updatedAt, rows, ...(page === 0 ? { totalPages: pages.length, ranges } : {}) });
    assert.equal(upload.status, 200);
  }

  const { ranges: seen } = await (await instance.fetch(request('/mobile/data', KEY))).json();
  const names = (range) => range.workspaces.map(({ name, tokens }) => [name, tokens]);
  assert.deepEqual(names(seen.yesterday), [['src', 700], ['docs', 300]]);
  assert.deepEqual(names(seen.last7), [['src', 750], ['docs', 300]]);
  assert.deepEqual(names(seen.last30), [['docs', 4300], ['src', 750]]);
  assert.equal(seen.last30.tokens, 5050);
  assert.equal(seen.last30.sessions.length, 4);
  assert.deepEqual(seen.last30.workspaces[0].models.map(({ name }) => name), ['claude-opus-5-6']);
});

test('電腦還沒上傳逐日資料時，退回每日合計', async () => {
  const past = await pastRanges({ get: async () => undefined }, 'my-pc', pastWindows(device(), NOW), {});
  assert.deepEqual(past, { revision: '', ranges: {} });
  const { ranges } = mobileView(device(), 'MY-PC', { staleAfterMs: 600000, usdToTwd: 31.5, past: past.ranges }, NOW);
  assert.equal(ranges.yesterday.tokens, 700);
  assert.equal(ranges.yesterday.workspaces, null);
});

test('手機已有同一份資料時只回未變更，電腦一回報就給新的', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ usd: { twd: 31.2 } }));
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const first = await (await hub([device()]).fetch(request('/mobile/data', KEY))).json();
  const ask = async (record, have) => (await hub([record]).fetch(new Request('https://hub.test/mobile/data', { headers: { authorization: `Bearer ${KEY}`, 'x-have': have } }))).json();
  assert.equal((await ask(device(), first.rev)).unchanged, true);
  assert.equal((await ask(device({ receivedAt: new Date(NOW + 1000).toISOString() }), first.rev)).unchanged, undefined);
  // App 靠版本號判斷要不要自己換新版，兩種回覆都要帶
  assert.equal(first.app, version);
  assert.equal((await ask(device(), first.rev)).app, version);
});

test('手機端與 Hub 用同一份工具對照表，圖示也都在', () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8').replace("'./clientCatalog.cjs'", "'./clientCatalog'");
  for (const name of ['clientCatalog', 'vendorPresentation']) assert.equal(read(`../public/shared/${name}.js`), read(`../src/${name}.cjs`));
  for (const icon of Object.values(vendors.ROW_ICON_MASKS)) assert.ok(existsSync(new URL(`../public/icons/${icon}.svg`, import.meta.url)), icon);
});

test('回顧補回電腦沒上傳的舊日細項，跨年份或總計不足時不補', () => {
  const day = (date, tokens, parts) => ({ date, tokens, cost: 1, perClient: {}, perModel: {}, ...parts });
  const parts = { cacheReadTokens: 900, outputTokens: 20, unclassifiedTokens: 0, tokenComponentsAvailable: true };
  // 已知的兩天：12/20 的 1000，加上今天即時的 1000（快取 600、寫出 100）
  const allTime = { totalTokens: 5000, cacheReadTokens: 3900, cacheWriteTokens: 60, outputTokens: 180, unclassifiedTokens: 0 };
  const view = (daily, total = allTime) => {
    const base = device();
    Object.assign(base.periods.allTime, total);
    base.history = { daily, summary: {} };
    return recapView(base, { staleAfterMs: 600000, usdToTwd: 31.5 }, NOW).history.daily;
  };
  const recent = day('2026-12-20', 1000, parts);

  const filled = view([day('2026-10-01', 2000), day('2026-11-01', 1000), recent]);
  assert.deepEqual(filled.slice(0, 2).map((d) => [d.cacheReadTokens, d.cacheWriteTokens, d.outputTokens]), [[1600, 40, 40], [800, 20, 20]]);
  assert.equal(filled[2].outputTokens, 20);

  assert.equal(view([day('2025-12-01', 1000), day('2026-11-01', 2000), recent])[0].outputTokens, undefined);
  assert.equal(view([day('2026-11-01', 3000), recent], { ...allTime, totalTokens: 2500, cacheReadTokens: 1600, outputTokens: 130 })[0].outputTokens, undefined);
});
