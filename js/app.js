import { db } from './db.js';
import {
  gridHand, positionsFor, nextPosition, remapPosition, blindPosted, foldCost,
  niceLadder, STREETS, MIN_PLAYERS, MAX_PLAYERS,
} from './poker.js';

const APP_VERSION = '0.1.2';
const app = document.getElementById('app');

// ---------- settings (small, per device) ----------

const SETTINGS_KEY = 'ht.settings';
const DRAFT_KEY = 'ht.draft';
const DEFAULT_SETTINGS = {
  type: 'cash',
  tableSize: 9,
  blinds: { cash: { sb: 1, bb: 3, ante: 0 }, tourney: { sb: 100, bb: 200, ante: 200 } },
  venues: [],
};

function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
    return { ...DEFAULT_SETTINGS, ...saved, blinds: { ...DEFAULT_SETTINGS.blinds, ...saved.blinds } };
  } catch {
    return structuredClone(DEFAULT_SETTINGS);
  }
}
function saveSettings() {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch {}
}
const settings = loadSettings();

// The in-progress hand survives the app being closed mid-entry.
function saveDraft() {
  if (state.screen !== 'hand' || state.editing) return;
  try { localStorage.setItem(DRAFT_KEY, JSON.stringify({ sessionId: state.session.id, form: state.form })); } catch {}
}
function loadDraft(session) {
  try {
    const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null');
    if (d && d.sessionId === session.id && d.form.handNo === session.nextHandNo) return d.form;
  } catch {}
  return null;
}
function clearDraft() {
  try { localStorage.removeItem(DRAFT_KEY); } catch {}
}

// ---------- state ----------

const state = {
  screen: 'home',
  session: null,   // session shown on the hand screen
  hands: [],       // its hands
  form: null,      // hand being entered or edited
  editing: null,   // original hand when editing
  panel: null,     // 'pos' | 'blinds'
  missing: null,   // Set of section keys that failed validation
  draft: null,     // form data for new-session / session-info screens
};

// ---------- formatting ----------

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const num = v => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };
const fmtNum = v => (v == null || v === '' ? '' : String(+(+v).toFixed(2)));
const today = () => new Date().toLocaleDateString('en-CA');
const sign = v => (v > 0 ? 'pos' : v < 0 ? 'neg' : '');

function money(v, type) {
  if (v == null) return '';
  const s = Math.abs(v).toLocaleString(undefined, { maximumFractionDigits: 2 });
  return (v < 0 ? '−' : '') + (type === 'cash' ? '$' : '') + s;
}
const signed = (v, type) => (v > 0 ? '+' : '') + money(v, type);

function fmtDate(iso) {
  const [y, m, d] = (iso || '').split('-').map(Number);
  if (!y) return '';
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}

const blindsLabel = (o, type) =>
  `${money(o.sb, type)}/${money(o.bb, type)}${o.ante ? ` (${money(o.ante, type)})` : ''}`;

function stats(hands) {
  const n = hands.length;
  const pct = k => (n ? Math.round((100 * k) / n) : 0);
  return {
    n,
    vpip: pct(hands.filter(h => h.action === 'call' || h.action === 'raise').length),
    pfr: pct(hands.filter(h => h.action === 'raise').length),
    net: hands.reduce((t, h) => t + (h.net || 0), 0),
    flagged: hands.filter(h => h.flagged).length,
  };
}

// Actual money result, once the session has the numbers for it.
function sessionResult(s) {
  const cost = (s.buyIn || 0) + (s.addOns || 0);
  if (s.type === 'cash') return s.cashOut == null ? null : s.cashOut - cost;
  return s.endedAt ? (s.prize || 0) - cost : null;
}

// ---------- small templates ----------

const chip = (label, on, act, arg, extra = '') =>
  `<button class="chip ${on ? 'on' : ''} ${extra}" data-act="${act}" data-arg="${esc(arg)}">${esc(label)}</button>`;

const amountInput = (field, value, type) =>
  `<span class="amt-wrap">${type === 'cash' ? '<span class="cur">$</span>' : ''}<input class="amt-input" data-field="${field}" inputmode="decimal" autocomplete="off" value="${esc(value)}" placeholder="0"></span>`;

const amountChips = (values, current, field, type) =>
  values.map(v => chip(money(v, type), num(current) === v, 'amt', `${field}:${v}`)).join('');

const stepper = (value, act) =>
  `<div class="stepper"><button data-act="${act}" data-arg="-1" aria-label="Fewer players">−</button><span>${value}<small> players</small></span><button data-act="${act}" data-arg="1" aria-label="More players">+</button></div>`;

const miss = key => (state.missing?.has(key) ? 'missing' : '');

// ---------- where the app is running ----------

// Each browser and the Home Screen app keep separate data on iOS, so warn
// when the app is open in a browser tab.
const BANNER_KEY = 'ht.bannerDismissed';
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent);

function browserName() {
  const ua = navigator.userAgent;
  if (/CriOS/.test(ua)) return 'Chrome';
  if (/FxiOS/.test(ua)) return 'Firefox';
  if (/EdgiOS|Edg\//.test(ua)) return 'Edge';
  if (/Chrome\//.test(ua)) return 'Chrome';
  if (/Safari\//.test(ua)) return 'Safari';
  return 'a browser';
}

function installHint() {
  if (!isIOS()) return 'use your browser menu and choose Install app or Add to Home Screen';
  return /CriOS|FxiOS|EdgiOS/.test(navigator.userAgent)
    ? 'tap the Share icon in the address bar, then Add to Home Screen'
    : 'tap Share (the square with an arrow), then Add to Home Screen';
}

function browserBanner() {
  if (isStandalone()) return '';
  try { if (sessionStorage.getItem(BANNER_KEY)) return ''; } catch {}
  const b = browserName();
  return `<div class="banner">
    <b>You're in ${b}, not the Home Screen app.</b>
    Hands saved here stay in ${b} and won't appear in the app. To install it, ${installHint()}, then open Hands from your Home Screen.
    <button data-act="dismissBanner">Dismiss</button>
  </div>`;
}

// ---------- toast ----------

let toastTimer;
function toast(msg, onTap, label = 'Undo', ms = onTap ? 6000 : 2500) {
  const t = document.getElementById('toast');
  t.innerHTML = `<span>${esc(msg)}</span>${onTap ? `<button>${esc(label)}</button>` : ''}`;
  t.hidden = false;
  if (onTap) t.querySelector('button').onclick = () => { t.hidden = true; onTap(); };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}

// ---------- screens ----------

function render() {
  const screens = { home: renderHome, newSession: renderNewSession, hand: renderHand, history: renderHistory, sessionInfo: renderSessionInfo, settings: renderSettings };
  app.innerHTML = screens[state.screen]();
  app.dataset.screen = state.screen;
}

function show(screen) {
  state.screen = screen;
  render();
  window.scrollTo(0, 0);
}

// Home

async function showHome() {
  const [sessions, hands] = await Promise.all([db.all('sessions'), db.all('hands')]);
  const byId = {};
  for (const h of hands) (byId[h.sessionId] ||= []).push(h);
  state.home = {
    sessions: sessions.sort((a, b) => b.startedAt - a.startedAt),
    stats: Object.fromEntries(sessions.map(s => [s.id, stats(byId[s.id] || [])])),
    flagged: hands.filter(h => h.flagged).length,
  };
  show('home');
}

function renderHome() {
  const { sessions, stats: st, flagged } = state.home;
  const active = sessions.find(s => !s.endedAt);
  const past = sessions.filter(s => s.endedAt);
  return `
  <header class="bar"><h1>Hand Tracker</h1><button class="icon" data-act="settings" aria-label="Settings">⚙︎</button></header>
  <main class="pad">
    ${browserBanner()}
    ${active ? `
      <div class="card">
        <div class="eyebrow">In progress</div>
        <div class="card-title">${esc(active.venue || 'Session')}</div>
        <div class="muted">${fmtDate(active.date)} · ${blindsLabel(active, active.type)}</div>
        <div class="muted">${st[active.id].n} hands · <span class="${sign(st[active.id].net)}">${signed(st[active.id].net, active.type)}</span></div>
        <button class="btn primary block big" data-act="resume" data-arg="${active.id}">Resume</button>
      </div>`
    : `<button class="btn primary block big" data-act="newSession">New session</button>`}
    ${flagged ? `<button class="btn block" data-act="flagged">★ Review flagged hands (${flagged})</button>` : ''}
    <h2>Past sessions</h2>
    ${past.length ? `<ul class="list">${past.map(s => {
      const result = sessionResult(s);
      const v = result ?? st[s.id].net;
      return `<li><button class="row" data-act="openSession" data-arg="${s.id}">
        <span class="grow"><b>${esc(s.venue || 'Session')}</b><br><small class="muted">${fmtDate(s.date)} · ${s.type === 'cash' ? blindsLabel(s, 'cash') : 'Tournament'} · ${st[s.id].n} hands</small></span>
        <span class="amt ${sign(v)}">${signed(v, result != null ? 'cash' : s.type)}</span>
      </button></li>`;
    }).join('')}</ul>` : '<p class="muted">No finished sessions yet.</p>'}
  </main>`;
}

// New session

function showNewSession() {
  const b = settings.blinds[settings.type];
  const positions = positionsFor(settings.tableSize);
  state.draft = {
    date: today(), venue: settings.venues[0] || '', type: settings.type,
    sb: fmtNum(b.sb), bb: fmtNum(b.bb), ante: fmtNum(b.ante), buyIn: '',
    tableSize: settings.tableSize, position: positions[positions.length - 1],
  };
  show('newSession');
}

function renderNewSession() {
  const d = state.draft, isT = d.type === 'tourney';
  return `
  <header class="bar"><button class="icon" data-act="home" aria-label="Back">‹</button><h1>New session</h1></header>
  <main class="pad form">
    ${browserBanner()}
    <div class="seg">${chip('Cash game', !isT, 'draftType', 'cash')}${chip('Tournament', isT, 'draftType', 'tourney')}</div>
    <label class="field"><span>Venue</span><input data-field="venue" value="${esc(d.venue)}" autocomplete="off" placeholder="Where are you playing?"></label>
    ${settings.venues.length ? `<div class="chips scroll">${settings.venues.slice(0, 8).map(v => chip(v, v === d.venue, 'draftVenue', v)).join('')}</div>` : ''}
    <label class="field"><span>Date</span><input type="date" data-field="date" value="${esc(d.date)}"></label>
    <div class="field-row">
      <label class="field"><span>Small blind</span><input inputmode="decimal" data-field="sb" value="${esc(d.sb)}"></label>
      <label class="field"><span>Big blind</span><input inputmode="decimal" data-field="bb" value="${esc(d.bb)}"></label>
      ${isT ? `<label class="field"><span>BB ante</span><input inputmode="decimal" data-field="ante" value="${esc(d.ante)}"></label>` : ''}
    </div>
    <label class="field"><span>${isT ? 'Buy-in ($)' : 'Buy-in'}</span><input inputmode="decimal" data-field="buyIn" value="${esc(d.buyIn)}" placeholder="0"></label>
    <div class="field"><span>Players at the table</span>${stepper(d.tableSize, 'draftSize')}</div>
    <div class="field"><span>Your position on the first hand</span>
      <div class="chips wrap">${positionsFor(d.tableSize).map(p => chip(p, p === d.position, 'draftPos', p)).join('')}</div>
    </div>
    <button class="btn primary block big" data-act="startSession">Start session</button>
  </main>`;
}

async function startSession() {
  const d = state.draft;
  const sb = num(d.sb) ?? 0, bb = num(d.bb), ante = num(d.ante) || 0;
  if (!(bb > 0)) return toast('Enter the big blind');
  const venue = d.venue.trim();
  const now = Date.now();
  const s = {
    id: uid(), date: d.date || today(), venue, type: d.type,
    sb, bb, ante: d.type === 'tourney' ? ante : 0,
    buyIn: num(d.buyIn) || 0, addOns: 0, cashOut: null, prize: null, finish: null, notes: '',
    tableSize: d.tableSize, position: d.position, nextHandNo: 1,
    startedAt: now, endedAt: null, updatedAt: now, synced: false,
  };
  await db.put('sessions', s);
  settings.type = d.type;
  settings.tableSize = d.tableSize;
  settings.blinds[d.type] = { sb, bb, ante: s.ante };
  if (venue) settings.venues = [venue, ...settings.venues.filter(v => v !== venue)].slice(0, 20);
  saveSettings();
  clearDraft();
  showHand(s.id);
}

// Hand entry

function defaultToCall(f) {
  if (f.facing === 'raise') return '';
  return fmtNum(Math.max(f.bb - blindPosted(f.position, f.tableSize, f.sb, f.bb), 0));
}

function newForm() {
  const s = state.session;
  const f = {
    handNo: s.nextHandNo, position: s.position, tableSize: s.tableSize, sb: s.sb, bb: s.bb, ante: s.ante,
    cards: null, facing: 'none', toCall: '', action: null, raiseTo: '',
    flop: null, street: null, won: null, amount: '', notes: '', flagged: false,
  };
  f.toCall = defaultToCall(f);
  return f;
}

function formFromHand(h) {
  return {
    handNo: h.handNo, position: h.position, tableSize: h.tableSize, sb: h.sb, bb: h.bb, ante: h.ante,
    cards: h.cards, facing: h.facing, toCall: fmtNum(h.toCall), action: h.action, raiseTo: fmtNum(h.raiseTo),
    flop: h.action === 'fold' ? null : (h.playersToFlop || 0), street: h.resultStreet, won: h.won,
    amount: fmtNum(Math.abs(h.net || 0)), notes: h.notes || '', flagged: !!h.flagged,
  };
}

async function showHand(sessionId) {
  state.session = await db.get('sessions', sessionId);
  state.hands = await db.handsFor(sessionId);
  state.editing = null;
  state.form = loadDraft(state.session) || newForm();
  state.panel = null;
  show('hand');
}

async function editHand(id) {
  const h = await db.get('hands', id);
  state.session = await db.get('sessions', h.sessionId);
  state.hands = await db.handsFor(h.sessionId);
  state.editing = h;
  state.form = formFromHand(h);
  state.panel = null;
  show('hand');
}

// Keep the session's "current table" in step with the hand being entered.
function syncSession() {
  if (state.editing) return;
  const s = state.session, f = state.form;
  Object.assign(s, { position: f.position, tableSize: f.tableSize, sb: f.sb, bb: f.bb, ante: f.ante, updatedAt: Date.now(), synced: false });
  db.put('sessions', s);
  saveDraft();
}

function cardGrid(sel) {
  let cells = '';
  for (let r = 0; r < 13; r++) {
    for (let c = 0; c < 13; c++) {
      const h = gridHand(r, c);
      const kind = r === c ? 'pair' : c > r ? 'suited' : 'off';
      cells += `<button class="cell ${kind} ${h === sel ? 'on' : ''}" data-act="cards" data-arg="${h}">${h}</button>`;
    }
  }
  return `<div class="grid ${miss('cards')}">${cells}</div>`;
}

function raiseToLadder(f) {
  const call = num(f.toCall) || f.bb;
  return f.facing === 'raise' ? niceLadder(2.5 * call, 5 * call) : niceLadder(2 * f.bb, 10 * f.bb);
}

function renderHand() {
  const s = state.session, f = state.form, editing = !!state.editing, type = s.type;
  const net = state.hands.reduce((t, h) => t + (h.net || 0), 0);
  const played = f.action && f.action !== 'fold';
  return `
  <header class="bar">
    <button class="icon" data-act="${editing ? 'backToHistory' : 'home'}" aria-label="Back">‹</button>
    <h1>${editing ? `Edit hand #${f.handNo}` : `Hand #${f.handNo}`}</h1>
    ${editing ? '' : `<span class="net ${sign(net)}">${signed(net, type)}</span><button class="icon" data-act="history" aria-label="Session hands">☰</button>`}
  </header>
  <main class="pad hand ${played || editing ? 'has-savebar' : ''}">
    ${editing ? '' : browserBanner()}
    <div class="meta">
      ${stepper(f.tableSize, 'size')}
      <button class="chip poschip ${state.panel === 'pos' ? 'on' : ''}" data-act="panel" data-arg="pos">${f.position}</button>
      <button class="chip ${state.panel === 'blinds' ? 'on' : ''}" data-act="panel" data-arg="blinds">${type === 'tourney' ? 'Lvl ' : ''}${blindsLabel(f, type)}</button>
      ${editing ? '' : '<button class="chip ghost" data-act="skip">Skip ›</button>'}
    </div>
    ${state.panel === 'pos' ? `<div class="panel"><div class="chips wrap">${positionsFor(f.tableSize).map(p => chip(p, p === f.position, 'setPos', p)).join('')}</div></div>` : ''}
    ${state.panel === 'blinds' ? `
      <div class="panel">
        <div class="field-row">
          <label class="field"><span>Small blind</span><input inputmode="decimal" data-field="sb" value="${esc(fmtNum(f.sb))}"></label>
          <label class="field"><span>Big blind</span><input inputmode="decimal" data-field="bb" value="${esc(fmtNum(f.bb))}"></label>
          ${type === 'tourney' ? `<label class="field"><span>BB ante</span><input inputmode="decimal" data-field="ante" value="${esc(fmtNum(f.ante))}"></label>` : ''}
        </div>
        <button class="btn primary block" data-act="blindsDone">Done</button>
      </div>` : ''}

    <div class="label">Hand <b class="cards-sel">${f.cards || '—'}</b></div>
    ${cardGrid(f.cards)}

    <section class="sec">
      <div class="label">Facing</div>
      <div class="chips">${chip('Unopened', f.facing === 'none', 'facing', 'none')}${chip('Limped', f.facing === 'limp', 'facing', 'limp')}${chip('Raised', f.facing === 'raise', 'facing', 'raise')}</div>
      <div class="amount-row"><label>To call</label>${amountInput('toCall', f.toCall, type)}</div>
      ${f.facing === 'raise' ? `<div class="chips scroll">${amountChips(niceLadder(2 * f.bb, 12 * f.bb), f.toCall, 'toCall', type)}</div>` : ''}
    </section>

    <section class="sec ${miss('action')}">
      <div class="label">My action</div>
      <div class="actions">${['fold', 'check', 'call', 'raise'].map(a =>
        `<button class="btn act-${a} ${f.action === a ? 'on' : ''}" data-act="action" data-arg="${a}">${cap(a)}</button>`).join('')}</div>
      ${f.action === 'raise' ? `
        <div class="amount-row"><label>Raise to</label>${amountInput('raiseTo', f.raiseTo, type)}</div>
        <div class="chips scroll">${amountChips(raiseToLadder(f), f.raiseTo, 'raiseTo', type)}</div>` : ''}
    </section>

    ${played ? renderResult(f, type) : ''}

    <section class="sec">
      <div class="notes-row">
        <textarea data-field="notes" rows="2" placeholder="Notes (tap the mic on the keyboard to dictate)">${esc(f.notes)}</textarea>
        <button class="flag ${f.flagged ? 'on' : ''}" data-act="flag" aria-label="Flag for review">${f.flagged ? '★' : '☆'}</button>
      </div>
    </section>
    ${editing ? '<button class="btn danger block" data-act="deleteHand">Delete hand</button>' : ''}
  </main>
  ${played || editing ? `<footer class="savebar"><button class="btn primary block big" data-act="saveHand">${editing ? 'Save changes' : 'Save hand'}</button></footer>` : ''}`;
}

function renderResult(f, type) {
  const counts = [];
  for (let n = 2; n <= f.tableSize; n++) counts.push(chip(String(n), f.flop === n, 'flop', n));
  const streets = f.flop > 0 ? ['flop', 'turn', 'river', 'showdown'] : [];
  return `
    <section class="sec ${miss('flop')}">
      <div class="label">Players to the flop</div>
      <div class="chips wrap">${chip('No flop', f.flop === 0, 'flop', 0)}${counts.join('')}</div>
    </section>
    ${f.flop !== null ? `
    <section class="sec ${miss('result')}">
      <div class="label">Result${f.flop === 0 ? ' — preflop' : ''}</div>
      ${streets.length ? `<div class="chips">${streets.map(k => chip(STREETS[k], f.street === k, 'street', k)).join('')}</div>` : ''}
      <div class="actions two">
        <button class="btn won ${f.won === true ? 'on' : ''}" data-act="won" data-arg="1">Won</button>
        <button class="btn lost ${f.won === false ? 'on' : ''}" data-act="won" data-arg="0">Lost</button>
      </div>
      <div class="amount-row"><label>Net ${f.won === false ? 'lost' : 'won'}</label>${amountInput('amount', f.amount, type)}</div>
    </section>` : ''}`;
}

async function saveHand() {
  const f = state.form, s = state.session, editing = state.editing;
  const fold = f.action === 'fold';
  const missing = [];
  if (!f.cards) missing.push('cards');
  if (!f.action) missing.push('action');
  if (f.action && !fold) {
    if (f.flop === null) missing.push('flop');
    else if (!f.street || f.won === null) missing.push('result');
  }
  if (missing.length) {
    state.missing = new Set(missing);
    if (fold && !editing) f.action = null;
    render();
    document.querySelector('.missing')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    const what = { cards: 'your hand', action: 'your action', flop: 'players to the flop', result: 'the result' };
    return toast(`Pick ${missing.map(k => what[k]).join(', ')}`);
  }

  const sb = num(f.sb) ?? 0, bb = num(f.bb) ?? 0, ante = num(f.ante) || 0;
  const amt = Math.abs(num(f.amount) ?? 0);
  const hand = {
    id: editing?.id || uid(), sessionId: s.id, handNo: f.handNo, ts: editing?.ts || Date.now(),
    tableSize: f.tableSize, position: f.position, sb, bb, ante,
    cards: f.cards, facing: f.facing, toCall: num(f.toCall), action: f.action,
    raiseTo: f.action === 'raise' ? num(f.raiseTo) : null,
    sawFlop: !fold && f.flop > 0, playersToFlop: !fold && f.flop > 0 ? f.flop : null,
    resultStreet: fold ? 'pre' : f.street, won: fold ? false : f.won,
    net: (fold ? -foldCost(f.position, f.tableSize, sb, bb, ante) : f.won ? amt : -amt) || 0,
    notes: f.notes.trim(), flagged: f.flagged, updatedAt: Date.now(), synced: false,
  };
  await db.put('hands', hand);

  if (editing) {
    toast('Hand updated');
    return backToHistory();
  }

  const prev = { position: s.position, tableSize: s.tableSize, nextHandNo: s.nextHandNo, form: { ...f } };
  state.hands.push(hand);
  Object.assign(s, { nextHandNo: f.handNo + 1, position: nextPosition(f.position, f.tableSize), tableSize: f.tableSize, updatedAt: Date.now() });
  await db.put('sessions', s);
  state.form = newForm();
  state.panel = null;
  clearDraft();
  render();
  window.scrollTo(0, 0);
  const desc = hand.action === 'fold' ? 'fold' : `${hand.won ? 'won' : 'lost'} ${money(amt, s.type)}`;
  toast(`#${hand.handNo} ${hand.cards} ${desc} — saved`, () => undoSave(hand, prev));
}

async function undoSave(hand, prev) {
  const s = state.session;
  await db.del('hands', hand.id);
  state.hands = state.hands.filter(h => h.id !== hand.id);
  Object.assign(s, { position: prev.position, tableSize: prev.tableSize, nextHandNo: prev.nextHandNo, updatedAt: Date.now() });
  await db.put('sessions', s);
  state.form = { ...prev.form, action: hand.action === 'fold' ? null : prev.form.action };
  saveDraft();
  if (state.screen === 'hand') render();
}

// History

async function showHistory(sessionId, filter = 'all') {
  state.historySessionId = sessionId;
  state.filter = filter;
  const sessions = await db.all('sessions');
  state.sessionsById = Object.fromEntries(sessions.map(s => [s.id, s]));
  state.historyHands = (sessionId ? await db.handsFor(sessionId) : (await db.all('hands')).filter(h => h.flagged))
    .sort((a, b) => b.ts - a.ts);
  show('history');
}

const backToHistory = () => showHistory(state.historySessionId, state.filter);

function handRow(h, showSession) {
  const s = state.sessionsById[h.sessionId] || {}, type = s.type;
  const vs = h.facing === 'raise' ? ` vs ${money(h.toCall, type)}` : h.facing === 'limp' ? ' vs limp' : '';
  const act = h.action === 'raise' ? `Raise to ${money(h.raiseTo, type)}${vs}`
    : h.action === 'call' ? `Call ${money(h.toCall, type)}`
    : cap(h.action) + (h.action === 'fold' ? vs : '');
  const outcome = h.action === 'fold' ? ''
    : `${h.sawFlop ? `${h.playersToFlop}-way flop · ` : ''}${h.won ? 'Won' : 'Lost'} ${h.resultStreet === 'showdown' ? 'at showdown' : h.resultStreet === 'pre' ? 'preflop' : `on the ${h.resultStreet}`}`;
  return `<li><button class="row hand-row" data-act="editHand" data-arg="${h.id}">
    <span class="hno">#${h.handNo}</span>
    <span class="hpos">${h.position}</span>
    <span class="hcards">${h.cards}</span>
    <span class="grow">${act}${outcome ? `<br><small class="muted">${outcome}</small>` : ''}
      ${showSession ? `<br><small class="muted">${esc(s.venue || '')} · ${fmtDate(s.date)}</small>` : ''}
      ${h.notes ? `<br><small class="note">${esc(h.notes)}</small>` : ''}</span>
    <span class="amt ${sign(h.net)}">${h.flagged ? '<span class="star">★</span> ' : ''}${h.net ? signed(h.net, type) : ''}</span>
  </button></li>`;
}

function renderHistory() {
  const s = state.historySessionId ? state.sessionsById[state.historySessionId] : null;
  const all = state.historyHands;
  const list = state.filter === 'played' ? all.filter(h => h.action !== 'fold')
    : state.filter === 'flagged' ? all.filter(h => h.flagged) : all;
  const st = stats(all);
  const result = s && sessionResult(s);
  return `
  <header class="bar"><button class="icon" data-act="historyBack" aria-label="Back">‹</button>
    <h1>${s ? esc(s.venue || 'Session') : 'Flagged hands'}</h1></header>
  <main class="pad">
    ${s ? `
      <div class="card">
        <div class="muted">${fmtDate(s.date)} · ${s.type === 'cash' ? 'Cash' : 'Tournament'} · ${blindsLabel(s, s.type)}</div>
        <div class="stats">
          <div><b>${st.n}</b><small>hands</small></div>
          <div><b>${st.vpip}%</b><small>VPIP</small></div>
          <div><b>${st.pfr}%</b><small>PFR</small></div>
          <div><b class="${sign(st.net)}">${signed(st.net, s.type)}</b><small>hands net</small></div>
          ${result != null ? `<div><b class="${sign(result)}">${signed(result, 'cash')}</b><small>result</small></div>` : ''}
        </div>
        <div class="btn-row">
          ${s.endedAt ? `<button class="btn" data-act="sessionInfo" data-arg="${s.id}">Session details</button>`
            : `<button class="btn primary" data-act="endSession" data-arg="${s.id}">End session</button>`}
          <button class="btn" data-act="exportSession" data-arg="${s.id}">Export CSV</button>
        </div>
      </div>
      <div class="chips">${chip('All', state.filter === 'all', 'filter', 'all')}${chip('Played', state.filter === 'played', 'filter', 'played')}${chip(`Flagged (${st.flagged})`, state.filter === 'flagged', 'filter', 'flagged')}</div>`
    : ''}
    ${list.length ? `<ul class="list">${list.map(h => handRow(h, !s)).join('')}</ul>` : '<p class="muted">No hands here yet.</p>'}
  </main>`;
}

// End session / session details

async function showSessionInfo(id, mode) {
  const s = await db.get('sessions', id);
  state.infoSession = s;
  state.infoMode = mode;
  state.infoNet = stats(await db.handsFor(id)).net;
  state.draft = {
    venue: s.venue, date: s.date, buyIn: fmtNum(s.buyIn), addOns: fmtNum(s.addOns),
    cashOut: fmtNum(s.cashOut), prize: fmtNum(s.prize), finish: s.finish ?? '', notes: s.notes || '',
  };
  show('sessionInfo');
}

function reconHtml() {
  const s = state.infoSession, d = state.draft;
  const cost = (num(d.buyIn) || 0) + (num(d.addOns) || 0);
  const back = s.type === 'cash' ? num(d.cashOut) : num(d.prize) || 0;
  const handsLine = `<div>Hands total <b class="${sign(state.infoNet)}">${signed(state.infoNet, s.type)}</b></div>`;
  if (back == null) return handsLine;
  const actual = back - cost;
  return `<div>Session result <b class="${sign(actual)}">${signed(actual, 'cash')}</b></div>${handsLine}
    ${s.type === 'cash' ? `<div class="muted small">Difference ${signed(actual - state.infoNet, 'cash')} — rake, tips, or hands not recorded</div>` : ''}`;
}

function renderSessionInfo() {
  const s = state.infoSession, d = state.draft, isT = s.type === 'tourney', end = state.infoMode === 'end';
  const field = (label, key, attrs = 'inputmode="decimal"') =>
    `<label class="field"><span>${label}</span><input ${attrs} data-field="${key}" value="${esc(d[key])}"></label>`;
  return `
  <header class="bar"><button class="icon" data-act="backToHistorySession" aria-label="Back">‹</button><h1>${end ? 'End session' : 'Session details'}</h1></header>
  <main class="pad form">
    ${field('Venue', 'venue', 'autocomplete="off"')}
    ${field('Date', 'date', 'type="date"')}
    <div class="field-row">${field('Buy-in', 'buyIn')}${field(isT ? 'Rebuys / add-ons' : 'Add-ons', 'addOns')}</div>
    ${isT ? `<div class="field-row">${field('Finish place', 'finish', 'inputmode="numeric"')}${field('Prize', 'prize')}</div>`
      : field('Cash-out', 'cashOut')}
    <label class="field"><span>Session notes</span><textarea data-field="notes" rows="3">${esc(d.notes)}</textarea></label>
    <div class="card recon" id="recon">${reconHtml()}</div>
    <button class="btn primary block big" data-act="saveSessionInfo">${end ? 'End session' : 'Save'}</button>
    ${end ? '' : '<button class="btn danger block" data-act="deleteSession">Delete session</button>'}
  </main>`;
}

async function saveSessionInfo() {
  const s = state.infoSession, d = state.draft, end = state.infoMode === 'end';
  if (end && s.type === 'cash' && num(d.cashOut) == null) return toast('Enter your cash-out (0 if you busted)');
  Object.assign(s, {
    venue: d.venue.trim(), date: d.date, buyIn: num(d.buyIn) || 0, addOns: num(d.addOns) || 0,
    cashOut: num(d.cashOut), prize: num(d.prize), finish: parseInt(d.finish, 10) || null,
    notes: d.notes.trim(), updatedAt: Date.now(), synced: false,
  });
  if (end) {
    s.endedAt = Date.now();
    clearDraft();
  }
  await db.put('sessions', s);
  toast(end ? 'Session ended' : 'Saved');
  return end ? showHome() : showHistory(s.id);
}

async function deleteSession() {
  const s = state.infoSession;
  const hands = await db.handsFor(s.id);
  if (!confirm(`Delete this session and its ${hands.length} hands? This can't be undone.`)) return;
  for (const h of hands) await db.del('hands', h.id);
  await db.del('sessions', s.id);
  toast('Session deleted');
  showHome();
}

// Settings

async function showSettings() {
  const [persisted, sessions, hands] = await Promise.all([
    navigator.storage?.persisted?.().catch(() => false),
    db.all('sessions'),
    db.all('hands'),
  ]);
  state.device = { persisted, sessions: sessions.length, hands: hands.length };
  show('settings');
}

function renderSettings() {
  return `
  <header class="bar"><button class="icon" data-act="home" aria-label="Back">‹</button><h1>Settings</h1></header>
  <main class="pad">
    <div class="card">
      <h2>This device</h2>
      <dl class="facts">
        <dt>Running as</dt><dd>${isStandalone() ? 'Home Screen app' : `Browser tab (${browserName()})`}</dd>
        <dt>Stored here</dt><dd>${state.device.sessions} sessions, ${state.device.hands} hands</dd>
        <dt>Storage</dt><dd>${state.device.persisted ? 'Protected from automatic clearing' : 'Not protected (iOS may clear it if unused)'}</dd>
      </dl>
      <p class="muted small">${isStandalone() ? 'Hands logged in a browser tab are stored separately and don’t appear here.'
        : `This data stays in ${browserName()}. The Home Screen app keeps its own, separate data. To install it, ${installHint()}.`}</p>
    </div>
    <div class="card">
      <h2>Google Sheet sync</h2>
      <p class="muted">Coming next: hands sync automatically to a Google Sheet in your account, and a summary is emailed to you when a session ends.</p>
    </div>
    <div class="card">
      <h2>Venues</h2>
      ${settings.venues.length ? `<ul class="list">${settings.venues.map(v => `<li class="row"><span class="grow">${esc(v)}</span><button class="icon" data-act="removeVenue" data-arg="${esc(v)}" aria-label="Remove ${esc(v)}">×</button></li>`).join('')}</ul>`
        : '<p class="muted">Venues you play at are remembered here.</p>'}
    </div>
    <div class="card">
      <h2>Data</h2>
      <button class="btn block" data-act="exportAll">Export all hands (CSV)</button>
      <button class="btn block" data-act="checkUpdate">Check for updates</button>
      <p class="muted small">Until sync is set up, export a CSV after each session as a backup.</p>
    </div>
    <p class="muted small center">Hand Tracker ${APP_VERSION}</p>
  </main>`;
}

// ---------- CSV export ----------

const CSV_COLUMNS = [
  ['session_date', (h, s) => s.date], ['venue', (h, s) => s.venue], ['game', (h, s) => s.type],
  ['hand_no', h => h.handNo], ['time', h => new Date(h.ts).toISOString()], ['table_size', h => h.tableSize],
  ['position', h => h.position], ['sb', h => h.sb], ['bb', h => h.bb], ['ante', h => h.ante],
  ['cards', h => h.cards], ['facing', h => h.facing], ['to_call', h => h.toCall], ['action', h => h.action],
  ['raise_to', h => h.raiseTo], ['players_to_flop', h => h.playersToFlop], ['result_street', h => h.resultStreet],
  ['won', h => h.won], ['net', h => h.net], ['flagged', h => h.flagged], ['notes', h => h.notes],
  ['session_id', h => h.sessionId], ['hand_id', h => h.id],
];

function toCsv(hands, sessionsById) {
  const cell = v => {
    const t = String(v ?? '');
    return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  const rows = hands.map(h => CSV_COLUMNS.map(([, get]) => cell(get(h, sessionsById[h.sessionId] || {}))).join(','));
  return [CSV_COLUMNS.map(([name]) => name).join(','), ...rows].join('\n');
}

async function exportCsv(sessionId) {
  const sessions = await db.all('sessions');
  const byId = Object.fromEntries(sessions.map(s => [s.id, s]));
  const hands = (sessionId ? await db.handsFor(sessionId) : await db.all('hands'))
    .sort((a, b) => a.ts - b.ts);
  if (!hands.length) return toast('No hands to export');
  const s = sessionId && byId[sessionId];
  const name = s ? `hands-${s.date}-${(s.venue || 'session').replace(/[^\w-]+/g, '_')}.csv` : `hands-all-${today()}.csv`;
  const file = new File([toCsv(hands, byId)], name, { type: 'text/csv' });
  if (navigator.canShare?.({ files: [file] })) {
    try { return await navigator.share({ files: [file], title: name }); }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------- actions ----------

const form = () => state.form;

function setFacing(v) {
  const f = form();
  f.facing = v;
  f.toCall = defaultToCall(f);
}

const actions = {
  home: showHome,
  settings: showSettings,
  newSession: showNewSession,
  resume: showHand,
  flagged: () => showHistory(null, 'flagged'),
  openSession: id => showHistory(id),
  history: () => showHistory(state.session.id),
  historyBack: () => {
    const s = state.historySessionId && state.sessionsById[state.historySessionId];
    return s && !s.endedAt ? showHand(s.id) : showHome();
  },
  backToHistory,
  backToHistorySession: () => showHistory(state.infoSession.id),
  filter: f => { state.filter = f; render(); },
  editHand,
  endSession: id => showSessionInfo(id, 'end'),
  sessionInfo: id => showSessionInfo(id, 'edit'),
  saveSessionInfo,
  deleteSession,
  exportSession: id => exportCsv(id),
  exportAll: () => exportCsv(null),
  checkUpdate: async () => {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (!reg) return location.reload();
    await reg.update();
    toast(reg.installing || reg.waiting ? 'Downloading update…' : `You're on the latest version (${APP_VERSION})`);
  },
  dismissBanner: () => {
    try { sessionStorage.setItem(BANNER_KEY, '1'); } catch {}
    render();
  },
  removeVenue: v => { settings.venues = settings.venues.filter(x => x !== v); saveSettings(); render(); },

  // new session
  draftType: t => {
    const b = settings.blinds[t];
    Object.assign(state.draft, { type: t, sb: fmtNum(b.sb), bb: fmtNum(b.bb), ante: fmtNum(b.ante) });
    render();
  },
  draftVenue: v => { state.draft.venue = v; render(); },
  draftSize: d => {
    const dr = state.draft, n = Math.min(Math.max(dr.tableSize + +d, MIN_PLAYERS), MAX_PLAYERS);
    dr.position = remapPosition(dr.position, dr.tableSize, n);
    dr.tableSize = n;
    render();
  },
  draftPos: p => { state.draft.position = p; render(); },
  startSession,

  // hand entry
  cards: h => { form().cards = h; saveDraft(); render(); },
  facing: v => { setFacing(v); saveDraft(); render(); },
  amt: arg => {
    const [field, v] = arg.split(':');
    form()[field] = v;
    saveDraft();
    render();
  },
  action: a => {
    const f = form();
    f.action = a;
    if (a === 'fold' && !state.editing) return saveHand();
    saveDraft();
    render();
  },
  flop: n => {
    const f = form();
    f.flop = +n;
    if (f.flop === 0) f.street = 'pre';
    else if (f.street === 'pre') f.street = null;
    saveDraft();
    render();
  },
  street: k => { form().street = k; saveDraft(); render(); },
  won: v => {
    const f = form();
    f.won = v === '1';
    // Losing preflop: prefill what went in.
    if (!f.won && f.street === 'pre' && f.amount === '') {
      const posted = blindPosted(f.position, f.tableSize, num(f.sb), num(f.bb));
      const invested = f.action === 'raise' ? num(f.raiseTo) : f.action === 'call' ? (num(f.toCall) || 0) + posted : posted;
      if (invested) f.amount = fmtNum(invested);
    }
    saveDraft();
    render();
  },
  flag: () => { form().flagged = !form().flagged; saveDraft(); render(); },
  size: d => {
    const f = form(), n = Math.min(Math.max(f.tableSize + +d, MIN_PLAYERS), MAX_PLAYERS);
    if (n === f.tableSize) return;
    f.position = remapPosition(f.position, f.tableSize, n);
    f.tableSize = n;
    if (f.flop > n) f.flop = null;
    if (f.facing !== 'raise') f.toCall = defaultToCall(f);
    syncSession();
    render();
  },
  panel: p => { state.panel = state.panel === p ? null : p; render(); },
  setPos: p => {
    const f = form();
    f.position = p;
    if (f.facing !== 'raise') f.toCall = defaultToCall(f);
    state.panel = null;
    syncSession();
    render();
  },
  blindsDone: () => {
    const f = form();
    const sb = num(f.sb), bb = num(f.bb);
    if (!(bb > 0)) return toast('Enter the big blind');
    Object.assign(f, { sb: sb ?? 0, bb, ante: num(f.ante) || 0 });
    if (f.facing !== 'raise') f.toCall = defaultToCall(f);
    state.panel = null;
    syncSession();
    render();
  },
  skip: () => {
    const f = form();
    f.position = nextPosition(f.position, f.tableSize);
    if (f.facing !== 'raise') f.toCall = defaultToCall(f);
    syncSession();
    render();
    toast(`Skipped — you're now ${f.position}`);
  },
  saveHand,
  deleteHand: async () => {
    if (!confirm('Delete this hand?')) return;
    await db.del('hands', state.editing.id);
    toast('Hand deleted');
    backToHistory();
  },
};

app.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const fn = actions[el.dataset.act];
  if (!fn) return;
  state.missing = null;
  Promise.resolve(fn(el.dataset.arg)).catch(err => { console.error(err); toast(`Error: ${err.message}`); });
});

app.addEventListener('input', e => {
  const field = e.target.dataset.field;
  if (!field) return;
  const target = state.screen === 'hand' ? state.form : state.draft;
  target[field] = e.target.value;
  if (state.screen === 'hand') saveDraft();
  if (state.screen === 'sessionInfo') document.getElementById('recon').innerHTML = reconHtml();
});

window.addEventListener('error', e => toast(`Error: ${e.message}`));
window.addEventListener('unhandledrejection', e => toast(`Error: ${e.reason?.message || e.reason}`));

// ---------- start ----------

// Look for a new version on launch and whenever the app comes back to the
// foreground; offer a reload once it has been downloaded.
function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController) toast('New version ready', () => location.reload(), 'Reload', 15000);
  });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(reg => {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') reg.update().catch(() => {});
    });
  }).catch(() => {});
}

async function init() {
  registerServiceWorker();
  navigator.storage?.persist?.().catch(() => {});
  const active = (await db.all('sessions')).find(s => !s.endedAt);
  return active ? showHand(active.id) : showHome();
}

init();
