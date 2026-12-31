import { api, avatarUrl, curve, following, moved, read, write } from './leaderboard.js';
import { openPerson } from './person.js';
import { ago, card, compact, costShort, el, exact, redrawInPlace, segmented } from './ui.js';

const STORE_ME = 'tm.rank.me';
const STORE_VIEW = 'tm.rank.view';
const STORE_LOGIN = 'tm.rank.login';
const FRESH_MS = 60_000;
const PAGE = 50;

const view = { scope: 'all', period: 'month', sort: 'tokens', ...read(STORE_VIEW) };
const boards = new Map();
let root = null;
let login = '';
let busy = null;
let shown = null;

async function myId() {
  if (!login) return null;
  const kept = read(STORE_ME);
  if (kept?.login === login) return kept.id;
  const { rows } = await api(`/search?q=${encodeURIComponent(login)}`);
  const id = rows.find((row) => row.login.toLowerCase() === login.toLowerCase())?.id ?? null;
  if (id) write(STORE_ME, { login, id });
  return id;
}

const keyOf = () => `${view.period}:${view.sort}`;
const query = () => `period=${view.period}&sort=${view.sort}`;

// 只有正在看「追蹤中」，而且名單裡有還沒查過的人，才需要多查一次。
const lacksFollowed = (board) => view.scope === 'following' && following().some((id) => !board?.asked?.has(id));

async function fetchBoard(path) {
  const [me, page] = await Promise.all([myId(), api(`/board?${path}&offset=0`)]);
  const near = me ? await api(`/board?${path}&near=${me}`) : null;
  return { me, rows: page.rows, people: page.people, builtAt: page.builtAt, near: near?.rows || [], at: Date.now() };
}

async function fetchFollowed(path) {
  const ids = following();
  if (view.scope !== 'following' || !ids.length) return null;
  const { rows } = await api(`/people?${path}&ids=${ids.join(',')}`);
  return { followed: rows, asked: new Set(ids) };
}

export async function loadRank({ force = false } = {}) {
  const key = keyOf();
  const kept = boards.get(key);
  const old = force || !kept || kept.error || Date.now() - kept.at >= FRESH_MS;
  if (!old && !lacksFollowed(kept)) return true;
  if (busy === key) return true;
  busy = key;
  let done = false;
  try {
    const [board, followed] = await Promise.all([old ? fetchBoard(query()) : kept, fetchFollowed(query())]);
    boards.set(key, { ...board, ...followed });
    done = true;
    return true;
  } catch (error) {
    boards.set(key, { rows: [], near: [], ...kept, error: error.message, at: 0 });
    return false;
  } finally {
    if (busy === key) busy = null;
    if (key === keyOf()) {
      // 等待期間才切到「追蹤中」或多追蹤了人，補查一次
      if (done && lacksFollowed(boards.get(key))) loadRank();
      draw();
    }
  }
}

async function loadMore(button) {
  const key = keyOf();
  const board = boards.get(key);
  button.disabled = true;
  button.textContent = '載入中…';
  try {
    const { rows } = await api(`/board?${query()}&offset=${board.rows.length}`);
    const known = new Set(board.rows.map(({ id }) => id));
    board.rows.push(...rows.filter(({ id }) => !known.has(id)));
    // 名次每分鐘重排，頁尾可能整頁重複，仍要往後推進。
    if (!rows.length) board.people = board.rows.length;
    draw('list');
  } catch (error) {
    button.disabled = false;
    button.textContent = `${error.message.replace(/。$/, '')}，點這裡再試`;
  }
}

const amount = (row, sort = view.sort) => (sort === 'cost' ? costShort(row.cost) : compact(row.tokens));

function account(text) {
  const input = el('input', { type: 'text', value: login, placeholder: 'GitHub 帳號', ariaLabel: 'GitHub 帳號', autocomplete: 'username', autocapitalize: 'off', spellcheck: false, enterKeyHint: 'done', required: true });
  return card(null, null, el('p', { className: 'empty', textContent: text }),
    el('form', { className: 'account', onsubmit: (event) => {
      event.preventDefault();
      write(STORE_LOGIN, input.value.trim().replace(/^@/, ''));
      input.blur();
      signIn(input.value.trim().replace(/^@/, ''));
    } }, input, el('button', { type: 'submit', className: 'chip', textContent: '顯示' })));
}

function mine(board) {
  const row = board.near.find(({ id }) => id === board.me);
  if (!row && board.me) return card(null, null, el('p', { className: 'empty', textContent: '這段期間還沒有你的名次。' }));
  if (!row) return account(login ? `排行榜上找不到 @${login}，換一個 GitHub 帳號試試。` : '輸入你的 GitHub 帳號，這裡就會顯示你的名次。');
  const rival = board.near.find(({ rank }) => rank === (row.rank - 1 || 2));
  const gap = rival && `${row.rank === 1 ? '領先' : '距離'}第 ${rival.rank} 名 ${amount({ tokens: Math.abs(rival.tokens - row.tokens), cost: Math.abs(rival.cost - row.cost) })}`;
  return card(null, null,
    el('div', { className: 'eyebrow' }, el('span', { textContent: 'MY RANK' }), moved(row.move)),
    el('div', { className: 'my-rank' },
      el('p', { className: 'figure' }, el('span', { className: 'figure-exact', textContent: exact(row.rank) }), el('span', { className: 'figure-approx', textContent: `/ ${exact(board.people)}` })),
      curve(row.trend, 132, 44, 'my-curve')),
    gap ? el('p', { className: 'aside', textContent: gap }) : null);
}

function person(row, board) {
  const name = row.name || row.login;
  const avatar = el('img', { src: avatarUrl(row.id), alt: '', width: 32, height: 32, loading: 'lazy', decoding: 'async', referrerPolicy: 'no-referrer' });
  avatar.addEventListener('error', () => avatar.classList.add('gone'), { once: true });
  const open = () => openPerson(row, {
    period: view.period,
    sort: view.sort,
    isMe: row.id === board.me,
    mine: (period) => {
      const mineOn = boards.get(`${period}:${view.sort}`);
      return mineOn?.near.find(({ id }) => id === mineOn.me);
    },
    onFollow() {
      if (view.scope !== 'following') return;
      loadRank();
      draw('list');
    }
  });
  return el('li', {}, el('button', { type: 'button', className: `person ${row.id === board.me ? 'me' : ''}`, onclick: open },
    el('span', { className: `place ${row.rank <= 3 ? `top-${row.rank}` : ''}` }, el('b', { textContent: row.rank }), moved(row.move)),
    el('span', { className: `avatar ${row.live ? 'live' : ''}` }, avatar),
    el('span', { className: 'session-text' }, el('b', { textContent: name }), el('span', { textContent: `@${row.login}` })),
    curve(row.trend, 52, 20, 'small-curve') || el('span'),
    el('span', { className: 'session-value' },
      el('strong', { textContent: amount(row) }),
      el('span', { textContent: amount(row, view.sort === 'cost' ? 'tokens' : 'cost') }))));
}

function list(board) {
  const change = (name) => (value) => {
    view[name] = value;
    write(STORE_VIEW, view);
    loadRank();
    draw('list');
  };
  const controls = [
    el('div', { className: 'toggles uneven' },
      segmented([['all', '全球'], ['near', '你附近'], ['following', '追蹤中']], view.scope, change('scope'), '範圍'),
      segmented([['tokens', 'Token'], ['cost', '成本']], view.sort, change('sort'), '排序')),
    segmented([['day', '今日'], ['week', '本週'], ['month', '本月'], ['all', '總計']], view.period, change('period'), '期間')
  ];
  controls[1].classList.add('seg-wide');

  const ids = view.scope === 'following' ? following() : [];
  const rows = { all: board?.rows, near: board?.near, following: board?.followed?.filter(({ id }) => ids.includes(id)) }[view.scope];
  const waiting = busy === keyOf();
  const nobody = {
    all: '這裡還沒有人上榜。',
    near: '這段期間還沒有你的名次。',
    following: ids.length ? '追蹤的人在這段期間都沒有上榜。' : '點開榜單上的人，按「追蹤」，就會顯示在這裡。'
  };
  const empty = view.scope === 'following' && !ids.length ? nobody.following : waiting ? '載入中…' : board?.error || nobody[view.scope];
  const more = view.scope === 'all' && rows?.length && rows.length < board.people
    ? el('button', { type: 'button', className: 'more', textContent: `再看 ${Math.min(PAGE, board.people - rows.length)} 名`, onclick: (event) => loadMore(event.currentTarget) })
    : null;
  return card(null, null, ...controls,
    rows?.length
      ? el('ol', { className: 'people' }, rows.map((row) => person(row, board)))
      : el('p', { className: 'empty rank-empty', role: 'status' }, empty,
        board?.error && !waiting ? el('button', { type: 'button', className: 'chip', textContent: '再試一次', onclick: () => { loadRank({ force: true }); draw('list'); } }) : null),
    more);
}

function draw(tapped) {
  // 換期間或排序時先留著舊榜單並調淡，載入完再換，畫面才不會跳。
  const current = boards.get(keyOf());
  const pending = !current && busy !== null && shown;
  const board = current || (pending ? shown : undefined);
  if (current) shown = current;
  const cards = {
    stale: board?.error && board.rows.length ? el('p', { className: 'notice', textContent: `${board.error}以下是舊資料。` }) : null,
    mine: board?.rows.length ? mine(board) : null,
    list: list(board),
    note: board?.builtAt ? el('p', { className: 'install', textContent: `名次於${ago(new Date(board.builtAt).toISOString())}更新。資料來自 Token Monitor 社群排行榜，追蹤名單存在這支手機裡，和電腦版分開。` }) : null
  };
  for (const [id, node] of Object.entries(cards)) if (node) node.dataset.card = id;
  root.classList.toggle('pending', Boolean(pending));
  redrawInPlace(root, Object.values(cards).filter(Boolean), tapped);
}

// 換帳號後，先前查的榜單沒有這個人的名次，要重查。
function signIn(next) {
  if (next === login) return;
  login = next;
  boards.clear();
  busy = null;
  loadRank();
  draw();
}

export function showRank(target, account) {
  root = target;
  signIn(read(STORE_LOGIN) || account || '');
  if (!root.childElementCount) draw();
  loadRank();
}
