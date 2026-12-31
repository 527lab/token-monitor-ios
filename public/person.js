import { api, avatarUrl, curve, FOLLOW_LIMIT, following, moved, toggleFollow } from './leaderboard.js';
import { breakdown, composition, openSheet, section, updateSheet, usage } from './sheet.js';
import { compact, costShort, el, exact, hitRate, segmented, shortDate, svg } from './ui.js';

const PERIODS = [['day', '今日'], ['week', '本週'], ['month', '本月'], ['all', '總計']];
const FRESH_MS = 60_000;
const DAY_MS = 86_400_000;
const HEAT_DAYS = 182;
const CELL = 10;
const STEP = 13;
const MONTHS = 13;
const OTHER = { icon: null, color: '#8090a6' };

const kept = new Map();

// 工具與模型的名稱、圖示、顏色沿用電腦版的對照表，第一次點開才載入。
let catalog;
function loadCatalog() {
  const script = (name) => new Promise((resolve, reject) => {
    document.head.append(Object.assign(document.createElement('script'), { src: `/shared/${name}.js`, onload: resolve, onerror: reject }));
  });
  catalog ??= script('clientCatalog').then(() => script('vendorPresentation')).catch(() => { catalog = null; });
  return catalog;
}

function styleOf(id, label) {
  const vendors = window.TokenMonitorVendorPresentation;
  const entry = vendors?.VENDOR_PRESENTATION.find((vendor) => vendor.id === id);
  return {
    name: label,
    icon: vendors?.ROW_ICON_MASKS[id] || null,
    color: entry?.widgetInk ? '#c4c9d0' : entry?.widgetColor || entry?.color || OTHER.color
  };
}
const toolStyle = (id) => styleOf(id, window.TokenMonitorClientCatalog?.CLIENT_LABELS[id] || id);
const modelStyle = (model) => (model === 'other' ? { ...OTHER, name: '其他模型' } : styleOf(window.TokenMonitorVendorPresentation?.modelVendorFor(model), model));

// 沒有公開名稱的模型合併成一項，不論多大都排最後。
const styled = (rows, style) => [...rows].sort((a, b) => (a.name === 'other') - (b.name === 'other')).map((row) => ({ ...row, ...style(row.name) }));

const dayOf = (detail, date) => detail.days.find(([day]) => day === date) || [date, 0, 0, 0, [], [], []];

function mixOf(detail, period, date) {
  if (!date) return period === 'all' ? detail : detail.mixes[period];
  const [, tokens, cost, messages, tools, models, [input, output, cacheRead, cacheWrite, unclassified]] = dayOf(detail, date);
  const named = (rows) => rows.map(([name, used, price]) => ({ name, tokens: used, cost: price }));
  return { totals: { tokens, cost, messages, input, output, cacheRead, cacheWrite, unclassified }, tools: named(tools), models: named(models) };
}

function heatmap(detail, picked, onPick) {
  const end = Date.parse(`${detail?.today || new Date().toISOString().slice(0, 10)}T00:00:00Z`);
  const from = end - HEAT_DAYS * DAY_MS;
  const start = from - new Date(from).getUTCDay() * DAY_MS;
  const days = new Map((detail?.days || []).map((day) => [day[0], day]));
  const most = Math.max(0, ...[...days.values()].map(([, , cost]) => cost));
  const count = Math.round((end - start) / DAY_MS) + 1;
  const width = Math.ceil(count / 7) * STEP - (STEP - CELL);
  const height = MONTHS + 7 * STEP - (STEP - CELL);
  const dates = Array.from({ length: count }, (_, i) => new Date(start + i * DAY_MS).toISOString().slice(0, 10));
  const root = svg('svg', { class: 'heat', viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': '過去半年每日用量，點一格看當天' });
  dates.forEach((date, i) => {
    const [x, y] = [Math.floor(i / 7) * STEP, MONTHS + (i % 7) * STEP];
    const cost = days.get(date)?.[2] || 0;
    const level = cost > 0 ? Math.min(4, Math.floor((cost / most) * 4) + 1) : 0;
    root.append(svg('rect', { x, y, width: CELL, height: CELL, rx: 2, class: `heat-${level}${date === picked ? ' on' : ''}` }));
    if (date.endsWith('-01') && x < width - 2 * STEP) {
      const label = svg('text', { x, y: MONTHS - 5 });
      label.textContent = `${Number(date.slice(5, 7))}月`;
      root.append(label);
    }
  });
  if (detail) root.addEventListener('click', ({ clientX, clientY }) => {
    const box = root.getBoundingClientRect();
    const column = Math.floor(((clientX - box.left) / box.width) * width / STEP);
    const row = Math.floor((((clientY - box.top) / box.height) * height - MONTHS) / STEP);
    const date = row >= 0 && row < 7 && dates[column * 7 + row];
    if (date) onPick(date === picked ? '' : date);
  });
  return root;
}

function standing(place, ranks, gap) {
  const best = new Set(ranks).size > 1 ? `最高第 ${exact(Math.min(...ranks))} 名` : '';
  return el('section', {},
    el('div', { className: 'my-rank' },
      el('p', { className: 'figure' },
        el('span', { className: 'figure-exact', textContent: place.rank ? exact(place.rank) : '—' }),
        el('span', { className: 'figure-approx', textContent: place.people ? `/ ${exact(place.people)}` : '' }),
        moved(place.move)),
      best ? curve(ranks, 132, 44, 'my-curve') : null),
    best || gap ? el('p', { className: 'aside', textContent: [gap, best].filter(Boolean).join('　') }) : null);
}

const figures = ({ activeDays, streak, peak }) => el('dl', { className: 'heat-facts' },
  [['活躍天數', exact(activeDays)], ['目前連續', `${streak.current} 天`], ['最長連續', `${streak.longest} 天`], ['單日最高', compact(peak.tokens)]]
    .map(([label, value]) => el('div', {}, el('dt', { textContent: label }), el('dd', { textContent: value }))));

// mine(period) 回傳你在那段期間的用量，還沒查過就沒有。
export function openPerson(row, { period, sort, isMe, mine, onFollow }) {
  const state = { period, picked: '', failure: null };
  const set = (name) => (value) => { state[name] = value; updateSheet(entry); };

  function followButton() {
    const ids = following();
    const on = ids.includes(row.id);
    const full = !on && ids.length >= FOLLOW_LIMIT;
    const button = el('button', { type: 'button', className: `chip follow ${on ? 'on' : ''}`, disabled: full, textContent: full ? `已達 ${FOLLOW_LIMIT} 人` : on ? '追蹤中' : '追蹤' });
    button.setAttribute('aria-pressed', on);
    button.addEventListener('click', () => { toggleFollow(row.id); updateSheet(entry); onFollow(); });
    return button;
  }

  const entry = {
    kind: 'person',
    id: row.id,
    view() {
      const detail = kept.get(row.id)?.detail;
      const { login } = detail || row;
      const head = { avatar: avatarUrl(row.id), title: detail?.name || row.name || login, subtitle: `@${login}`, action: isMe ? null : followButton() };
      if (state.failure?.code === 'not_found') return { ...head, content: [el('p', { className: 'empty', textContent: '這個帳號沒有顯示在排行榜。' })] };

      const name = PERIODS.find(([id]) => id === state.period)[1];
      const place = detail?.periods[sort][state.period] || (state.period === period ? row : {});
      const ranks = (['month', 'all'].includes(state.period) && detail?.trend[sort][state.period] || []).map(([, rank]) => rank);
      const me = !isMe && place.tokens !== undefined && mine(state.period);
      const lead = me ? place[sort] - me[sort] : 0;
      const gap = me ? `比你${lead >= 0 ? '多' : '少'} ${sort === 'cost' ? costShort(Math.abs(lead)) : compact(Math.abs(lead))}` : '';

      const whole = detail && mixOf(detail, state.period);
      const mix = detail && (state.picked ? mixOf(detail, state.period, state.picked) : whole);
      const partsOf = ({ totals }) => ({ input: totals.input, cacheRead: totals.cacheRead, cacheWrite: totals.cacheWrite, output: totals.output, unknown: totals.unclassified });
      const during = el('span', { className: 'aside', textContent: state.picked ? shortDate(state.picked) : name });
      const tokens = mix?.totals.tokens || 0;

      const periods = segmented(PERIODS, state.period, (value) => { state.picked = ''; set('period')(value); }, `${login} 的期間`);
      periods.classList.add('seg-wide');
      return {
        ...head,
        content: [
          periods,
          standing(place, ranks, gap),
          usage(place.tokens || 0, place.cost || 0, [['訊息數', whole?.totals.messages ? exact(whole.totals.messages) : null], ['快取命中率', whole && hitRate(partsOf(whole))]], costShort),
          section('過去半年', null,
            heatmap(detail, state.picked, set('picked')),
            state.picked
              ? el('p', { className: 'picked' },
                el('span', { textContent: `${shortDate(state.picked)}　${compact(tokens)}　${costShort(mix.totals.cost)}` }),
                el('button', { type: 'button', textContent: `回到${name}`, onclick: () => set('picked')('') }))
              : detail && figures(detail)),
          detail ? null : el('p', { className: 'empty', role: 'status', textContent: state.failure?.message || '載入中…' }),
          state.failure && !detail ? el('button', { type: 'button', className: 'chip', textContent: '再試一次', onclick: () => { state.failure = null; load(); updateSheet(entry); } }) : null,
          tokens ? composition(partsOf(mix), tokens) : null,
          tokens ? breakdown('工具', styled(mix.tools, toolStyle), tokens, during) : null,
          tokens ? breakdown('模型', styled(mix.models, modelStyle), tokens, during.cloneNode(true)) : null,
          detail && !tokens ? el('p', { className: 'empty', textContent: `${state.picked ? '這天' : '這段期間'}沒有用量。` }) : null,
          /^[a-z\d-]{1,39}$/i.test(login)
            ? el('a', { className: 'more', href: `https://github.com/${login}`, target: '_blank', rel: 'noopener noreferrer', textContent: `在 GitHub 查看 @${login}` })
            : null
        ]
      };
    }
  };

  async function load() {
    const old = kept.get(row.id);
    if (old && Date.now() - old.at < FRESH_MS) return;
    try {
      const [detail] = await Promise.all([api(`/profiles/${row.id}`), loadCatalog()]);
      if (detail?.id !== row.id) throw new Error('排行榜回傳的資料不對，稍等一下再試。');
      kept.set(row.id, { detail, at: Date.now() });
      state.failure = null;
    } catch (error) {
      // 斷網時留著上次的內容；對方已退出排行榜就不能再顯示。
      if (error.code === 'not_found') kept.delete(row.id);
      state.failure = error;
    }
    updateSheet(entry);
  }

  openSheet(entry);
  load();
}
