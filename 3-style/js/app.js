import {
  FACES, MOVES, MOVE_BY_NAME, STICKERS, PIECE_OF, pieceType, pieceStickersFrom, stickerName,
  invertSequence, formatMoves,
} from './cube.js';
import { DEFAULT_WEIGHTS, LETTER_DESCRIPTIONS, moveCost } from './scoring.js';
import { CubeNet } from './net.js';
import { Cube3D } from './cube3d.js';

// ---------------------------------------------------------------- colours
const COLORS = {
  white: { hex: '#f4f4f4', v: [0, 1, 0] }, yellow: { hex: '#ffd500', v: [0, -1, 0] },
  green: { hex: '#009e60', v: [0, 0, 1] }, blue: { hex: '#0051ba', v: [0, 0, -1] },
  red: { hex: '#c41e3a', v: [1, 0, 0] }, orange: { hex: '#ff5800', v: [-1, 0, 0] },
};
const colorByVec = (v) => Object.keys(COLORS).find((k) => COLORS[k].v.every((x, i) => x === v[i]));
const neg = (v) => v.map((x) => -x);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

function faceColorNames(top, front) {
  const t = COLORS[top].v, f = COLORS[front].v, r = cross(t, f);
  return { U: top, F: front, R: colorByVec(r), D: colorByVec(neg(t)), B: colorByVec(neg(f)), L: colorByVec(neg(r)) };
}

// ---------------------------------------------------------------- settings
const STORAGE_KEY = 'commutator-finder-settings-v1';
const defaultStickers = () => {
  const find = (face, pos) => STICKERS.find((s) => s.face === face && s.pos.join() === pos.join()).index;
  return {
    corner: { buffer: find('U', [1, 1, 1]), t1: null, t2: null },  // UFR
    edge: { buffer: find('U', [0, 1, 1]), t1: null, t2: null },    // UF
  };
};
const settings = Object.assign({
  mode: 'corners', pure: true, depth: 3, wide: true, slice: true, top: 'white', front: 'green',
  weights: structuredClone(DEFAULT_WEIGHTS), selection: defaultStickers(),
}, JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}'));
settings.weights = { ...structuredClone(DEFAULT_WEIGHTS), ...settings.weights, letterCost: { ...DEFAULT_WEIGHTS.letterCost, ...settings.weights?.letterCost } };
const save = () => localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));

let activeSlot = null;      // {type, role}
let topK = 300;
let lastResults = [];
let selectedResult = null;

const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------- worker
const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
let requestId = 0;
let latestSearchId = 0;
let engineReady = false;
const families = () => ['face', ...(settings.wide ? ['wide'] : []), ...(settings.slice ? ['slice'] : [])];

worker.onmessage = (e) => {
  const msg = e.data;
  if (msg.type === 'ready') {
    engineReady = true;
    const s = msg.stats;
    $('engine-status').innerHTML = `Engine ready: ${s.cores.toLocaleString()} cores (of ${s.coresExamined.toLocaleString()} examined) × ` +
      `${s.setups.toLocaleString()} setups ≤ 3 moves<br>index built in ${Math.round(s.coreMs + s.setupMs)} ms`;
    maybeSearch();
  } else if (msg.type === 'results') {
    if (msg.id !== latestSearchId) return; // stale
    lastResults = msg.results;
    renderStats(msg.stats);
    renderResults();
    practiceOnResults();
  } else if (msg.type === 'error') {
    $('search-stats').innerHTML = `<span style="color:var(--danger)">Error: ${msg.message}</span>`;
    console.error(msg.message);
  }
};
function initEngine() {
  engineReady = false;
  $('engine-status').textContent = 'Building commutator index…';
  worker.postMessage({ type: 'init', id: ++requestId, families: families() });
}

// ---------------------------------------------------------------- selection
const slotList = () => {
  const s = [];
  if (settings.mode !== 'edges') s.push(...['buffer', 't1', 't2'].map((role) => ({ type: 'corner', role })));
  if (settings.mode !== 'corners') s.push(...['buffer', 't1', 't2'].map((role) => ({ type: 'edge', role })));
  return s;
};
const ROLE_LABEL = { buffer: 'buffer', t1: 'target 1', t2: 'target 2' };
const MARK = { buffer: 'B', t1: '1', t2: '2' };

function selectionComplete() {
  return slotList().every(({ type, role }) => settings.selection[type][role] !== null);
}

function onStickerClick(idx) {
  const type = pieceType(idx);
  if (type === 'center') return;
  let slot = activeSlot;
  if (!slot || slot.type !== type) {
    // no matching active slot: fill the first empty slot of this type, else target 1
    const slots = slotList().filter((s) => s.type === type);
    if (!slots.length) return flash(`Switch mode to select ${type}s`);
    slot = slots.find((s) => s.role !== 'buffer' && settings.selection[type][s.role] === null) || slots[1];
  }
  const sel = settings.selection[type];
  // don't allow two roles on the same piece: clear the other one
  for (const role of ['buffer', 't1', 't2']) {
    if (role !== slot.role && sel[role] !== null && PIECE_OF[sel[role]] === PIECE_OF[idx]) {
      if (role === 'buffer') return flash('That piece is your buffer. Pick a different piece, or click the buffer slot first to change it.');
      sel[role] = null;
    }
  }
  sel[slot.role] = idx;
  // advance to the next empty slot
  const next = slotList().find((s) => settings.selection[s.type][s.role] === null);
  activeSlot = next || null;
  save();
  selectedResult = null;
  refreshSelectionUI();
  maybeSearch();
}

function flash(text) {
  const el = $('pick-hint');
  el.textContent = text;
  el.style.color = 'var(--danger)';
  clearTimeout(flash.t);
  flash.t = setTimeout(() => { el.style.color = ''; refreshSelectionUI(); }, 2200);
}

function faceHex() {
  const names = faceColorNames(settings.top, settings.front);
  return Object.fromEntries(FACES.map((f) => [f, COLORS[names[f]].hex]));
}

function swatchesFor(sticker) {
  const hex = faceHex();
  return `<span class="swatches">${pieceStickersFrom(sticker).map((s) => `<i style="background:${hex[STICKERS[s].face]}"></i>`).join('')}</span>`;
}

function markers() {
  const m = new Map();
  for (const { type, role } of slotList()) {
    const s = settings.selection[type][role];
    if (s !== null) m.set(s, { label: MARK[role], cls: type + '-mark' });
  }
  return m;
}

function refreshSelectionUI() {
  const slotsEl = $('slots');
  slotsEl.innerHTML = '';
  for (const slot of slotList()) {
    const s = settings.selection[slot.type][slot.role];
    const b = document.createElement('button');
    b.className = `slot ${slot.type}` + (activeSlot && activeSlot.type === slot.type && activeSlot.role === slot.role ? ' active' : '');
    b.innerHTML = `<span class="role">${slot.type} ${ROLE_LABEL[slot.role]}</span>
      <span class="value">${s === null ? '<span class="empty">click a sticker</span>' : `${stickerName(s)} ${swatchesFor(s)}`}</span>`;
    b.onclick = () => { activeSlot = slot; refreshSelectionUI(); };
    slotsEl.appendChild(b);
  }
  const hint = $('pick-hint');
  hint.style.color = '';
  if (activeSlot) {
    hint.innerHTML = `Click a <b>${activeSlot.type}</b> sticker to set the <b>${activeSlot.type} ${ROLE_LABEL[activeSlot.role]}</b>. The sticker you click sets the orientation.`;
  } else {
    hint.innerHTML = 'The algorithm sends the buffer sticker to target 1, target 1 to target 2, and target 2 back to the buffer. ' +
      'Click any sticker to change target 1, or click a slot to change it.';
  }
  const hex = faceHex();
  net.render(hex, markers(), activeSlot ? activeSlot.type : null);
  cube3d.setColors(hex);
  cube3d.setMarkers(markers());

  document.querySelectorAll('#mode-switch button').forEach((b) => b.classList.toggle('active', b.dataset.mode === settings.mode));
  const pureEl = $('opt-pure');
  pureEl.disabled = settings.mode === 'double';
  pureEl.checked = settings.mode === 'double' ? true : settings.pure;
  $('pure-label').textContent = pureEl.checked ? 'Pure only' : 'Allow impure';
  $('pure-note').innerHTML = settings.mode === 'double'
    ? 'Corners + Edges algorithms are always pure: both cycles are fixed, so nothing else can move.'
    : settings.pure
      ? `Only algorithms that move <b>just</b> the three selected ${settings.mode}.`
      : `Algorithms may also disturb ${settings.mode === 'corners' ? 'edges' : 'corners'}. Pure ones are still marked <span class="badge pure">PURE</span>.`;
}

// ---------------------------------------------------------------- search
let searchTimer = null;
function maybeSearch(delay = 0) {
  clearTimeout(searchTimer);
  if (!selectionComplete()) {
    lastResults = [];
    $('search-stats').textContent = '';
    $('results').innerHTML = `<div class="empty-state">Pick ${slotList().filter((s) => settings.selection[s.type][s.role] === null).map((s) => `${s.type} ${ROLE_LABEL[s.role]}`).join(', ')} to search.</div>`;
    $('btn-more').hidden = true;
    return;
  }
  searchTimer = setTimeout(runSearch, delay);
}

function currentQuery() {
  return {
    mode: settings.mode,
    corner: settings.mode !== 'edges' ? settings.selection.corner : undefined,
    edge: settings.mode !== 'corners' ? settings.selection.edge : undefined,
    pure: settings.mode === 'double' ? true : settings.pure,
    maxDepth: settings.depth,
    weights: settings.weights,
    topK,
  };
}

function runSearch() {
  if (!engineReady || !selectionComplete()) return;
  latestSearchId = ++requestId;
  $('search-stats').textContent = 'Searching…';
  worker.postMessage({ type: 'search', id: latestSearchId, query: currentQuery() });
}

function caseText() {
  const parts = [];
  for (const type of ['corner', 'edge']) {
    if ((type === 'corner' && settings.mode === 'edges') || (type === 'edge' && settings.mode === 'corners')) continue;
    const s = settings.selection[type];
    parts.push(`${stickerName(s.buffer)} → ${stickerName(s.t1)} → ${stickerName(s.t2)}`);
  }
  return parts.join('  +  ');
}

function renderStats(stats) {
  const pureInfo = settings.mode === 'double' || settings.pure ? '' : ` (<b>${stats.uniquePure.toLocaleString()}</b> pure)`;
  $('search-stats').innerHTML = `<b>${caseText()}</b>: found <b>${stats.unique.toLocaleString()}</b> distinct algorithms${pureInfo} ` +
    `from ${stats.candidates.toLocaleString()} setup × commutator matches across ${stats.setupsScanned.toLocaleString()} setups, in ${Math.round(stats.ms)} ms. ` +
    `Showing the best ${Math.min(lastResults.length, topK)}.`;
}

function breakdown(ids) {
  const w = settings.weights;
  const parts = [];
  let grip = null;
  for (const id of ids) {
    const ax = MOVES[id].axis;
    if (ax === 'x' || ax === 'z') {
      if (grip !== null && grip !== ax) parts.push(`<span class="regrip" title="grip change">regrip +${w.regripPenalty}</span>`);
      grip = ax;
    }
    parts.push(`<span>${MOVES[id].name} ${moveCost(id, w).toFixed(2)}</span>`);
  }
  return parts.join('');
}

function renderResults() {
  const box = $('results');
  box.innerHTML = '';
  if (!lastResults.length) {
    box.innerHTML = `<div class="empty-state">No algorithms of the form <code>[setup : [A, B]]</code> with ≤ ${settings.depth} setup moves for this case` +
      `${settings.mode !== 'double' && settings.pure ? '. Try allowing impure algorithms' : ''}${settings.depth < 3 ? ' or more setup moves' : ''}${!settings.wide || !settings.slice ? ' or more move types' : ''}.</div>`;
    $('btn-more').hidden = true;
    return;
  }
  const showImpure = settings.mode !== 'double' && !settings.pure;
  lastResults.forEach((r, i) => {
    const el = document.createElement('div');
    el.className = 'result' + (r.pure ? ' pure' : '') + (selectedResult && selectedResult.simplifiedText === r.simplifiedText ? ' selected' : '');
    const badge = r.pure ? '<span class="badge pure">PURE</span>'
      : `<span class="badge impure">also moves ${settings.mode === 'corners' ? 'edges' : 'corners'}</span>`;
    el.innerHTML = `
      <div class="rank">#${i + 1}</div>
      <div class="body">
        <div class="notation">${r.notation}</div>
        ${r.cancelled ? `<div class="original"><span class="original-label">before cancellation (${r.original.length}):</span>${r.originalText}</div>` : ''}
        <div class="alg">${r.simplifiedText}</div>
        <div class="meta"><span>${r.length} moves</span><span>${r.regrips} regrip${r.regrips === 1 ? '' : 's'}</span>
          <span>${r.setup.length} setup move${r.setup.length === 1 ? '' : 's'}</span>${showImpure || r.pure ? badge : ''}</div>
      </div>
      <div class="side">
        <div class="score" title="ergonomic score: lower is better">${r.score.toFixed(2)}</div>
        <button data-act="copy">copy</button>
        <button data-act="why">why?</button>
      </div>`;
    el.onclick = (e) => {
      const act = e.target.dataset?.act;
      if (act === 'copy') { navigator.clipboard?.writeText(r.simplifiedText); e.target.textContent = 'copied'; return; }
      if (act === 'why') {
        const ex = el.querySelector('.breakdown');
        if (ex) ex.remove();
        else el.insertAdjacentHTML('beforeend', `<div class="breakdown">${breakdown(r.simplified)}<span>= ${r.score.toFixed(2)}</span></div>`);
        return;
      }
      selectedResult = r;
      box.querySelectorAll('.result.selected').forEach((x) => x.classList.remove('selected'));
      el.classList.add('selected');
      loadPlayer(r);
    };
    box.appendChild(el);
  });
  $('btn-more').hidden = lastResults.length < topK;
}

// ---------------------------------------------------------------- player
const player = { alg: [], pos: 0, playing: false, busy: false };

function loadPlayer(r) {
  player.alg = r.simplified;
  player.playing = false;
  resetToCase();
  $('player-title').innerHTML = `${r.notation} <span class="muted">(${r.length} moves)</span>`;
}

function resetToCase() {
  player.pos = 0;
  cube3d.setState(Uint8Array.from({ length: 54 }, (_, i) => i));
  for (const id of invertSequence(player.alg)) cube3d.applyMoveInstant(id);
  cube3d.render();
  renderPlayerMoves();
}

function renderPlayerMoves() {
  const el = $('player-moves');
  el.innerHTML = player.alg.map((id, i) => `<span class="${i < player.pos ? 'done' : i === player.pos ? 'current' : ''}" data-i="${i}">${MOVES[id].name}</span>`).join('');
  $('pl-play').textContent = player.playing ? '❚❚' : '▶';
}

async function stepForward() {
  if (player.busy || player.pos >= player.alg.length) return false;
  player.busy = true;
  await cube3d.animateMove(player.alg[player.pos], Number($('pl-speed').value));
  player.pos++;
  player.busy = false;
  renderPlayerMoves();
  return true;
}
async function stepBack() {
  if (player.busy || player.pos <= 0) return;
  player.busy = true;
  player.pos--;
  await cube3d.animateMove(invertSequence([player.alg[player.pos]])[0], Number($('pl-speed').value));
  player.busy = false;
  renderPlayerMoves();
}
async function play() {
  if (player.pos >= player.alg.length) resetToCase();
  player.playing = true;
  renderPlayerMoves();
  while (player.playing && (await stepForward())) { /* keep going */ }
  player.playing = false;
  renderPlayerMoves();
}

// ---------------------------------------------------------------- scoring panel
function renderWeights() {
  const w = settings.weights;
  $('weights-table').innerHTML = Object.keys(DEFAULT_WEIGHTS.letterCost).map((l) => `
    <label><span class="letter">${l}</span><span class="desc">${LETTER_DESCRIPTIONS[l]}</span>
      <input type="number" step="0.1" min="0" data-letter="${l}" value="${w.letterCost[l]}"></label>`).join('');
  $('w-half').value = w.halfTurnMultiplier;
  $('w-prime').value = w.primeMultiplier;
  $('w-regrip').value = w.regripPenalty;
}
function onWeightsChanged() {
  save();
  maybeSearch(250);
}

// ---------------------------------------------------------------- orientation
function renderOrientation() {
  const top = $('top-color'), front = $('front-color');
  top.innerHTML = Object.keys(COLORS).map((c) => `<option ${c === settings.top ? 'selected' : ''}>${c}</option>`).join('');
  const valid = Object.keys(COLORS).filter((c) => c !== settings.top && COLORS[c].v.some((x, i) => x !== 0 && Math.abs(COLORS[settings.top].v[i]) !== 1));
  if (!valid.includes(settings.front)) settings.front = valid[0];
  front.innerHTML = valid.map((c) => `<option ${c === settings.front ? 'selected' : ''}>${c}</option>`).join('');
}
function rotateWhole(name) {
  const perm = MOVES[MOVE_BY_NAME.get(name)].perm;
  const names = faceColorNames(settings.top, settings.front);
  const next = {};
  FACES.forEach((f, i) => { next[STICKERS[perm[i * 9 + 4]].face] = names[f]; });
  settings.top = next.U; settings.front = next.F;
  save();
  renderOrientation();
  refreshSelectionUI();
}

// ---------------------------------------------------------------- wiring
const net = new CubeNet($('net'), { onStickerClick });
const cube3d = new Cube3D($('cube3d'), { onStickerClick });

document.querySelectorAll('#mode-switch button').forEach((b) => b.onclick = () => {
  settings.mode = b.dataset.mode;
  activeSlot = slotList().find((s) => settings.selection[s.type][s.role] === null) || null;
  topK = 300; save(); refreshSelectionUI(); maybeSearch();
});
$('opt-pure').onchange = (e) => { settings.pure = e.target.checked; topK = 300; save(); refreshSelectionUI(); maybeSearch(); };
$('opt-depth').value = settings.depth;
$('opt-depth').onchange = (e) => { settings.depth = Number(e.target.value); save(); maybeSearch(); };
$('fam-wide').checked = settings.wide;
$('fam-slice').checked = settings.slice;
$('fam-wide').onchange = (e) => { settings.wide = e.target.checked; save(); initEngine(); };
$('fam-slice').onchange = (e) => { settings.slice = e.target.checked; save(); initEngine(); };
$('btn-search').onclick = () => { if (selectionComplete()) runSearch(); else maybeSearch(); };
$('btn-more').onclick = () => { topK += 300; runSearch(); };

$('top-color').onchange = (e) => { settings.top = e.target.value; renderOrientation(); save(); refreshSelectionUI(); };
$('front-color').onchange = (e) => { settings.front = e.target.value; save(); refreshSelectionUI(); };
document.querySelectorAll('[data-rot]').forEach((b) => b.onclick = () => rotateWhole(b.dataset.rot));

$('weights-table').addEventListener('input', (e) => {
  const l = e.target.dataset.letter;
  if (l && e.target.value !== '') { settings.weights.letterCost[l] = Number(e.target.value); onWeightsChanged(); }
});
$('w-half').oninput = (e) => { settings.weights.halfTurnMultiplier = Number(e.target.value); onWeightsChanged(); };
$('w-prime').oninput = (e) => { settings.weights.primeMultiplier = Number(e.target.value); onWeightsChanged(); };
$('w-regrip').oninput = (e) => { settings.weights.regripPenalty = Number(e.target.value); onWeightsChanged(); };
$('w-reset').onclick = () => { settings.weights = structuredClone(DEFAULT_WEIGHTS); renderWeights(); onWeightsChanged(); };

$('pl-reset').onclick = () => { player.playing = false; if (!player.busy) resetToCase(); };
$('pl-back').onclick = () => { player.playing = false; stepBack(); };
$('pl-fwd').onclick = () => { player.playing = false; stepForward(); };
$('pl-play').onclick = () => { if (player.playing) { player.playing = false; renderPlayerMoves(); } else play(); };
$('pl-view').onclick = () => cube3d.setView(-28, -38);
$('player-moves').onclick = async (e) => {
  const i = Number(e.target.dataset?.i);
  if (Number.isNaN(i) || player.busy) return;
  player.playing = false;
  // jump: move instantly to state after i moves
  cube3d.setState(Uint8Array.from({ length: 54 }, (_, k) => k));
  for (const id of invertSequence(player.alg)) cube3d.applyMoveInstant(id);
  for (let k = 0; k < i; k++) cube3d.applyMoveInstant(player.alg[k]);
  cube3d.render();
  player.pos = i;
  renderPlayerMoves();
};

// ---------------------------------------------------------------- practice mode
// Draws a random case on the current buffer(s), hides the results while a timer runs, then reveals them.
const PRACTICE_KEY = 'commutator-finder-practice-v1';
const practice = {
  on: false, revealed: true, graded: true, start: 0, elapsed: 0, timer: null, loaded: false,
  session: { n: 0, known: 0, time: 0 },
  stats: JSON.parse(localStorage.getItem(PRACTICE_KEY) || '{}'), // caseText -> {seen, known, last: 1|0, sel}
};
const savePractice = () => localStorage.setItem(PRACTICE_KEY, JSON.stringify(practice.stats));

const caseTypes = () => ({ corners: ['corner'], edges: ['edge'], double: ['corner', 'edge'] })[settings.mode];

function randomTargets(type) {
  const buf = settings.selection[type].buffer;
  const pool = STICKERS.filter((s) => pieceType(s.index) === type && PIECE_OF[s.index] !== PIECE_OF[buf]).map((s) => s.index);
  const t1 = pool[Math.floor(Math.random() * pool.length)];
  const rest = pool.filter((i) => PIECE_OF[i] !== PIECE_OF[t1]);
  return { t1, t2: rest[Math.floor(Math.random() * rest.length)] };
}

function pickCase() {
  // about a third of the time, retry a case you last missed in this mode
  const current = selectionComplete() ? `${settings.mode}: ${caseText()}` : null;
  const missed = Object.entries(practice.stats).filter(([k, v]) => v.last === 0 && v.mode === settings.mode && v.sel && k !== current);
  if (missed.length && Math.random() < 0.35) {
    const [, v] = missed[Math.floor(Math.random() * missed.length)];
    const ok = Object.entries(v.sel).every(([type, sel]) => sel.buffer === settings.selection[type].buffer);
    if (ok) return structuredClone(v.sel);
  }
  return Object.fromEntries(caseTypes().map((type) => [type, { buffer: settings.selection[type].buffer, ...randomTargets(type) }]));
}

function tick() {
  practice.elapsed = (performance.now() - practice.start) / 1000;
  $('pr-timer').textContent = practice.elapsed.toFixed(1);
}

function nextCase() {
  const sel = pickCase();
  for (const type of Object.keys(sel)) Object.assign(settings.selection[type], sel[type]);
  activeSlot = null; selectedResult = null; topK = 300; save();
  practice.revealed = false; practice.graded = false; practice.loaded = false;
  document.body.classList.add('hidden-answer');
  player.alg = []; player.playing = false; resetToCase();
  $('player-title').textContent = 'Reveal to see the algorithms';
  refreshSelectionUI();
  $('pr-case').textContent = caseText();
  practice.start = performance.now();
  clearInterval(practice.timer); practice.timer = setInterval(tick, 100);
  $('pr-timer').classList.add('running');
  maybeSearch();
  renderPracticeUI();
}

function reveal() {
  if (practice.revealed) return;
  clearInterval(practice.timer); tick();
  $('pr-timer').classList.remove('running');
  practice.revealed = true;
  document.body.classList.remove('hidden-answer');
  practiceOnResults();
  renderPracticeUI();
}

function practiceOnResults() {
  if (!practice.on || !practice.revealed || practice.loaded || !lastResults.length) return;
  practice.loaded = true;
  selectedResult = lastResults[0];
  renderResults();
  loadPlayer(lastResults[0]);
  play();
}

function grade(knew) {
  if (!practice.revealed || practice.graded) return;
  practice.graded = true;
  const key = `${settings.mode}: ${caseText()}`;
  const sel = Object.fromEntries(caseTypes().map((type) => [type, { ...settings.selection[type] }]));
  const st = practice.stats[key] || { seen: 0, known: 0 };
  st.seen++; st.known += knew ? 1 : 0; st.last = knew ? 1 : 0; st.mode = settings.mode; st.sel = sel;
  practice.stats[key] = st; savePractice();
  practice.session.n++; practice.session.known += knew ? 1 : 0; practice.session.time += practice.elapsed;
  renderPracticeUI();
  nextCase();
}

function renderPracticeUI() {
  $('pr-reveal').disabled = practice.revealed;
  $('pr-got').disabled = $('pr-miss').disabled = !practice.revealed || practice.graded;
  const s = practice.session;
  const all = Object.values(practice.stats).filter((v) => v.mode === settings.mode);
  const missed = all.filter((v) => v.last === 0).length;
  $('pr-stats').innerHTML = (s.n ? `This session: <b>${s.known}/${s.n}</b> known, average ${(s.time / s.n).toFixed(1)} s to reveal. ` : '') +
    `${all.length} ${settings.mode === 'double' ? 'corner + edge' : settings.mode.slice(0, -1)} case${all.length === 1 ? '' : 's'} practised` +
    (missed ? `, ${missed} last missed (these come back more often)` : '') + '. Change the buffer or mode on the left at any time.';
}

function setPractice(on) {
  practice.on = on;
  document.body.classList.toggle('practicing', on);
  $('btn-practice').classList.toggle('on', on);
  $('btn-practice').textContent = on ? 'Exit practice' : 'Practice mode';
  $('practice').hidden = !on;
  if (on) nextCase();
  else { clearInterval(practice.timer); document.body.classList.remove('hidden-answer'); practice.revealed = true; }
}

$('btn-practice').onclick = () => setPractice(!practice.on);
$('pr-next').onclick = nextCase;
$('pr-reveal').onclick = reveal;
$('pr-got').onclick = () => grade(true);
$('pr-miss').onclick = () => grade(false);
$('pr-reset').onclick = () => {
  if (!confirm('Forget all practice results?')) return;
  practice.stats = {}; practice.session = { n: 0, known: 0, time: 0 }; savePractice(); renderPracticeUI();
};
document.addEventListener('keydown', (e) => {
  if (!practice.on || e.ctrlKey || e.metaKey || e.altKey || ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) return;
  if ([' ', 'n', 'N', '1', '2'].includes(e.key)) { e.preventDefault(); document.activeElement?.blur?.(); }
  if (e.key === ' ') reveal();
  else if (e.key === 'n' || e.key === 'N') nextCase();
  else if (e.key === '1') grade(true);
  else if (e.key === '2') grade(false);
});

renderOrientation();
renderWeights();
activeSlot = slotList().find((s) => settings.selection[s.type][s.role] === null) || null;
refreshSelectionUI();
maybeSearch();
initEngine();
