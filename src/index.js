import app from '../package.json' with { type: 'json' };
import hub, { HubDO as BaseHubDO } from '../hub/index.js';
import { usdToTwd } from './exchange.js';
import { pastRanges } from './ranges.js';
import { findDevice, mobileView, pastWindows, recapView } from './view.js';

export default hub;

const MIN_KEY_LENGTH = 32;
const RECOUNT_MS = 120_000;
const VIEWS = { '/mobile/data': mobileView, '/mobile/recap': (device, name, options) => recapView(device, options) };

function reply(status, body) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

async function sameText(left, right) {
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all([left, right].map(async (text) =>
    new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(text)))));
  return a.reduce((diff, byte, i) => diff | (byte ^ b[i]), 0) === 0;
}

// 在 Durable Object 裡先裁切再回傳：完整資料可達數 MB，手機流量與免費方案的 CPU 時間都吃不消。
export class HubDO extends BaseHubDO {
  async fetch(request) {
    const { pathname } = new URL(request.url);
    return Object.hasOwn(VIEWS, pathname) ? this.mobile(request, VIEWS[pathname]) : super.fetch(request);
  }

  async mobile(request, view) {
    if (request.method !== 'GET') return reply(405, { error: 'method_not_allowed' });

    const key = this.env.MOBILE_KEY || '';
    if (key.length < MIN_KEY_LENGTH) return reply(503, { error: 'mobile_key_not_set' });

    const given = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
    if (!(await sameText(given, key))) return reply(401, { error: 'unauthorized' });

    const wanted = this.env.MOBILE_DEVICE || '';
    const devices = await this.listDevices();
    const device = findDevice(devices, wanted);
    if (!device) {
      return reply(404, { error: 'device_not_found', wanted, available: devices.map((d) => d.deviceId) });
    }
    this.pastCache ??= {};
    const leaderboard = this.env.LEADERBOARD_LOGIN || '';
    const { revision, ranges: past } = await pastRanges(this.state.storage, device.deviceId, pastWindows(device), this.pastCache);
    // 會話的「執行中」會隨時間改變，所以就算電腦沒回報，每兩分鐘也重算一次。
    const rev = [app.version, device.receivedAt, revision, leaderboard, Math.floor(Date.now() / RECOUNT_MS)].join('|');
    if (request.headers.get('x-have') === rev) return reply(200, { unchanged: true, app: app.version, now: new Date().toISOString() });

    const body = view(device, wanted, { past, staleAfterMs: this.staleAfterMs, usdToTwd: await usdToTwd(this.state.storage), leaderboard });
    return reply(200, { ...body, app: app.version, rev });
  }
}
