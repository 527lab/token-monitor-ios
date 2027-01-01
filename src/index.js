import app from '../package.json' with { type: 'json' };
import hub, { HubDO as BaseHubDO } from '../hub/index.js';
import { usdToTwd } from './exchange.js';
import localModelConfig from './local-models.json' with { type: 'json' };
import { mergedPastRanges } from './ranges.js';
import { deviceChoices, deviceName, findDevice, mobileView, pastWindows, recapView } from './view.js';

export default hub;

const MIN_KEY_LENGTH = 32;
const RECOUNT_MS = 120_000;
const ALL = 'all';
const ALL_NAME = '全部裝置';
const VIEWS = { '/mobile/data': mobileView, '/mobile/recap': (target, name, options) => recapView(target, options) };

function reply(status, body) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

async function sameText(left, right) {
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all([left, right].map(async (text) =>
    new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(text)))));
  return a.reduce((diff, byte, i) => diff | (byte ^ b[i]), 0) === 0;
}

// 裝置名稱可能不是 ASCII，瀏覽器不能把它放進 x-have 標頭，所以版本號用雜湊。
async function digest(parts) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(parts))));
  return Array.from(bytes.subarray(0, 16), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

// 查詢參數優先，其次是 MOBILE_DEVICE；留空或 all 代表全部裝置。
function pick(devices, wanted) {
  if (!wanted || wanted.toLowerCase() === ALL) return { all: true, picked: devices };
  const device = devices.find((d) => d.deviceId === wanted) || findDevice(devices, wanted);
  return { all: false, picked: device ? [device] : [] };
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

    const asked = (new URL(request.url).searchParams.get('device') || '').trim();
    const wanted = asked || String(this.env.MOBILE_DEVICE || '').trim();
    const devices = await this.listDevices();
    const { all, picked } = pick(devices, wanted);
    if (!picked.length) {
      return reply(404, { error: 'device_not_found', wanted: all ? ALL : wanted, available: devices.map((d) => d.deviceId) });
    }
    const target = all ? picked : picked[0];
    const selected = all ? ALL : target.deviceId;
    const choices = deviceChoices(devices);

    this.pastCache ??= {};
    const leaderboard = this.env.LEADERBOARD_LOGIN || '';
    const { revision, ranges: past } = await mergedPastRanges(this.state.storage, picked.map((d) => d.deviceId), pastWindows(target), this.pastCache);
    const presentation = await this.getSyncSettings('limitAccountPresentation');
    // 會話的「執行中」會隨時間改變，所以就算電腦沒回報，每兩分鐘也重算一次。
    // 選擇的裝置也算進去，切換後手機手上的版本號一定對不上，不會拿到別台的「未變更」。
    const rev = await digest([
      app.version, localModelConfig, selected, picked.map((d) => [d.deviceId, d.receivedAt]), choices, revision,
      leaderboard, presentation.revision, Math.floor(Date.now() / RECOUNT_MS)
    ]);
    if (request.headers.get('x-have') === rev) return reply(200, { unchanged: true, app: app.version, now: new Date().toISOString() });

    const body = view(target, all ? ALL_NAME : deviceName(target), {
      past, staleAfterMs: this.staleAfterMs, usdToTwd: await usdToTwd(this.state.storage), leaderboard,
      limitPresentation: presentation.value, modelConfig: localModelConfig
    });
    return reply(200, { ...body, selected, devices: choices, app: app.version, rev });
  }
}
