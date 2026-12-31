import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { pairPage } from './pair.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const keysFile = path.join(root, '.keys.json');
const pairFile = path.join(root, 'pair.html');
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const wranglerBin = path.join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const RETRY_WAITS = [5, 10, 20, 30];
const NETWORK_ERROR = /time(d )?\s?out|fetch failed|UND_ERR|ECONN|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|socket hang up/i;
// Node 預設每個位址只試 0.25 秒就換下一個，網路稍慢或 IPv6 不通時會誤判成連不上。
const NETWORK_OPTIONS = '--dns-result-order=ipv4first --network-family-autoselection-attempt-timeout=2500';

function wrangler(args, { quiet = false, env = {} } = {}) {
  return spawnSync(process.execPath, [wranglerBin, ...args], {
    cwd: root,
    env: { ...process.env, NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} ${NETWORK_OPTIONS}`.trim(), WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true', ...env },
    stdio: quiet ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    encoding: 'utf8'
  });
}

// 用 throw 而不是 process.exit，finally 才會執行，暫存的金鑰檔才會被刪掉。
function stop(message) {
  throw new Error(message);
}

const sleep = (seconds) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));

// run 回傳 { result, detail }；只有連線問題才重試，其他錯誤重跑也沒用。
async function withRetry(run) {
  for (let attempt = 0; ; attempt += 1) {
    const { result, detail } = run();
    if (result.status === 0 || !NETWORK_ERROR.test(detail)) return { result, detail };
    if (attempt === RETRY_WAITS.length) {
      stop(`試了 ${attempt + 1} 次都連不上 Cloudflare（api.cloudflare.com）。
請先關掉 VPN 或遊戲加速器（例如 Surfshark、ExitLag、GearUP），再執行一次 setup.bat。
還是不行的話，讓電腦改連手機熱點再試。`);
    }
    console.log(`\n    連不上 Cloudflare，${RETRY_WAITS[attempt]} 秒後自動重試（第 ${attempt + 1} 次，共 ${RETRY_WAITS.length} 次）...`);
    await sleep(RETRY_WAITS[attempt]);
  }
}

function quietly(args) {
  return withRetry(() => {
    const result = wrangler(args, { quiet: true });
    return { result, detail: `${result.stdout}\n${result.stderr}` };
  });
}

function readKeys() {
  if (!fs.existsSync(keysFile)) return null;
  try {
    const keys = JSON.parse(fs.readFileSync(keysFile, 'utf8'));
    if (keys.mobileKey?.length >= 32) return keys;
  } catch { /* 下面統一回報 */ }
  stop('.keys.json 內容損壞。把它改名備份後再執行一次，會產生新的金鑰（手機要重新掃描）。');
}

async function confirm(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(`${question} (y/N) `);
  rl.close();
  return /^y(es)?$/i.test(answer.trim());
}

async function hubSecretNames() {
  const { result, detail } = await quietly(['secret', 'list', '--format', 'json']);
  if (result.status !== 0) {
    if (/10007|does not exist|not found/i.test(detail)) return null;
    stop(`查不到 Cloudflare 上的狀態：\n${result.stderr || result.stdout}`);
  }
  try {
    return JSON.parse(result.stdout.slice(result.stdout.indexOf('['))).map((s) => s.name);
  } catch {
    stop('看不懂 Cloudflare 回傳的內容，為了不蓋掉現有設定，先停下來。');
  }
}

function readEntries(file) {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

async function deploy(secrets) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'tm-ios-'));
  const secretsFile = path.join(temp, 'secrets.json');
  const outputFile = path.join(temp, 'output.ndjson');
  try {
    fs.writeFileSync(secretsFile, JSON.stringify(secrets), { mode: 0o600 });
    const { result } = await withRetry(() => {
      fs.rmSync(outputFile, { force: true });
      const attempt = wrangler(['deploy', '--secrets-file', secretsFile], { env: { WRANGLER_OUTPUT_FILE_PATH: outputFile } });
      const failure = readEntries(outputFile).find((entry) => entry.type === 'command-failed');
      return { result: attempt, detail: `${failure?.code || ''} ${failure?.message || ''}` };
    });
    if (result.status !== 0) stop('部署失敗，原因在上面的訊息裡。');
    const targets = readEntries(outputFile).find((entry) => entry.type === 'deploy')?.targets || [];
    const url = targets.find((target) => /^https:\/\/\S+\.workers\.dev$/.test(target));
    if (!url) stop('部署完成，但沒有拿到 workers.dev 網址。請到 Cloudflare 後台確認 workers.dev 網域已啟用。');
    return url;
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

async function verify(url, keys) {
  process.stdout.write('\n檢查中');
  // 新的 workers.dev 網址要等 DNS 生效，第一次可能要一兩分鐘。
  for (let i = 0; i < 40; i += 1) {
    try {
      const [mobile, anonymous] = await Promise.all([
        fetch(`${url}/mobile/data`, { headers: { authorization: `Bearer ${keys.mobileKey}` } }),
        fetch(`${url}/mobile/data`)
      ]);
      if (anonymous.status === 401 && [200, 404].includes(mobile.status)) {
        const body = await mobile.json();
        if (body.app === version || body.error === 'device_not_found') return true;
      }
    } catch { /* 還沒生效，繼續等 */ }
    process.stdout.write('.');
    await sleep(5);
  }
  return false;
}

// 有細項的用量不到八成，回顧就不會有「寫出」那一章。
async function partsCoverage(url, keys) {
  try {
    const response = await fetch(`${url}/mobile/recap`, { headers: { authorization: `Bearer ${keys.mobileKey}` } });
    const { history } = await response.json();
    const days = new Map([...history.dailyTotals, ...history.daily].map((day) => [day.date, day]));
    const total = (pick) => [...days.values()].reduce((sum, day) => sum + pick(day), 0);
    return Math.floor(100 * total((day) => (day.outputTokens > 0 ? day.tokens - (day.unclassifiedTokens || 0) : 0)) / total((day) => day.tokens));
  } catch {
    return NaN;
  }
}

function openInBrowser(file) {
  const [command, args] = process.platform === 'win32' ? ['explorer.exe', [file]]
    : process.platform === 'darwin' ? ['open', [file]] : ['xdg-open', [file]];
  spawn(command, args, { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
}

async function main() {
  if (!fs.existsSync(wranglerBin)) stop('還沒安裝套件，請改用 setup.bat 執行。');

  console.log('1/3 登入 Cloudflare');
  if ((await quietly(['whoami', '--json'])).result.status !== 0) {
    console.log('    會打開瀏覽器，登入或免費註冊後按 Allow。');
    if (wrangler(['login']).status !== 0) stop('沒有完成登入，再執行一次即可。');
  }

  console.log('\n2/3 部署');
  const keys = readKeys() || { mobileKey: randomBytes(32).toString('hex') };
  const existing = await hubSecretNames();
  const hasForeignHub = existing?.includes('TOKEN_MONITOR_SECRET') && !keys.hubSecret;
  if (hasForeignHub) {
    console.log('    你的 Cloudflare 已經有一個 token-monitor-hub。會更新它的程式，原本的資料和 Hub 密鑰都保留。');
    if (!(await confirm('    要繼續嗎？'))) stop('已取消，沒有更動任何東西。');
  } else {
    keys.hubSecret ||= randomBytes(32).toString('hex');
  }
  // 先存檔再部署：萬一部署到一半中斷，重跑時才會用同一組金鑰。
  fs.writeFileSync(keysFile, JSON.stringify(keys, null, 2), { mode: 0o600 });

  const url = await deploy({
    MOBILE_KEY: keys.mobileKey,
    ...(keys.hubSecret ? { TOKEN_MONITOR_SECRET: keys.hubSecret } : {})
  });

  console.log('\n3/3 產生配對頁');
  fs.writeFileSync(pairFile, pairPage({ url, ...keys }), { mode: 0o600 });
  const ready = await verify(url, keys);
  console.log(ready ? ` 正常（${version}）` : '\n    網址還沒生效，過幾分鐘再掃 QR Code 即可。');
  const coverage = ready ? await partsCoverage(url, keys) : NaN;
  if (coverage >= 0) console.log(`回顧：${coverage}% 的用量有細項${coverage < 80 ? '，未滿 80%，不會出現「寫出」頁' : ''}`);
  console.log(`\n完成。接下來照 pair.html 的兩個步驟做：\n${pairFile}`);
  openInBrowser(pairFile);
}

main().catch((error) => {
  console.error(`\n[停止] ${error.message}`);
  process.exitCode = 1;
});
