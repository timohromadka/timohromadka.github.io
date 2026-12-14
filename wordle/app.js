import { WordMap } from './map3d.js';
import { api, loadWords } from './engine.js';

const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = (x, d = 1) => Number(x).toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: 0 });
const ROWS = 6, COLS = 5;
const CLS = ['absent', 'present', 'correct'];
const WIN_MSGS = ['Unbelievable!', 'Brilliant', 'Excellent', 'Nice one', 'Solid', 'Close call!'];

const S = {
  words: [], isAnswer: [], index: new Map(), coords: null,
  row: 0, cur: '', busy: false, game: null, history: [], startTop: [], startN: 0,
  keys: {}, tab: 'analysis', compute: localStorage.getItem('wl-compute') === '1',
  answersOnly: localStorage.getItem('wl-answers-only') === '1',   // setting for the next new game
};
let map = null;

function toast(msg, ms = 1400) {
  const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg;
  $('#toasts').appendChild(t);
  setTimeout(() => { t.style.opacity = 0; setTimeout(() => t.remove(), 300); }, ms);
}

/* ---------------- board & keyboard ---------------- */
function buildBoard() {
  const b = $('#board'); b.innerHTML = '';
  for (let r = 0; r < ROWS; r++) {
    const row = document.createElement('div'); row.className = 'row';
    for (let c = 0; c < COLS; c++) { const t = document.createElement('div'); t.className = 'tile'; row.appendChild(t); }
    b.appendChild(row);
  }
}
function buildKeyboard() {
  const k = $('#keyboard'); k.innerHTML = '';
  ['qwertyuiop', 'asdfghjkl', '+zxcvbnm-'].forEach(line => {
    const row = document.createElement('div'); row.className = 'krow';
    for (const ch of line) {
      const b = document.createElement('button'); b.className = 'key';
      if (ch === '+') { b.textContent = 'Enter'; b.dataset.k = 'Enter'; b.classList.add('wide'); }
      else if (ch === '-') { b.textContent = '⌫'; b.dataset.k = 'Backspace'; b.classList.add('wide'); }
      else { b.textContent = ch; b.dataset.k = ch; b.id = 'key-' + ch; }
      b.addEventListener('click', () => { handleKey(b.dataset.k); b.blur(); });
      row.appendChild(b);
    }
    k.appendChild(row);
  });
}
const rowEl = r => $('#board').children[r];

function drawCurrent() {
  const tiles = rowEl(S.row).children;
  for (let c = 0; c < COLS; c++) {
    const ch = S.cur[c] || '';
    if (tiles[c].textContent !== ch) {
      tiles[c].textContent = ch;
      tiles[c].classList.toggle('filled', !!ch);
    }
  }
}
function shake() { const r = rowEl(S.row); r.classList.remove('shake'); void r.offsetWidth; r.classList.add('shake'); }

function handleKey(k) {
  if (S.busy || !S.game || S.game.done) return;
  if (k === 'Enter') return submit();
  if (k === 'Backspace') { S.cur = S.cur.slice(0, -1); return drawCurrent(); }
  if (/^[a-z]$/.test(k) && S.cur.length < COLS) { S.cur += k; drawCurrent(); }
}

async function submit() {
  if (S.cur.length < COLS) { toast('Not enough letters'); return shake(); }
  if (!S.index.has(S.cur)) { toast('Not in word list'); return shake(); }
  if (S.game.answers_only && !S.isAnswer[S.index.get(S.cur)]) { toast('Not in answer list'); return shake(); }
  S.busy = true;
  let res;
  try { res = await api('/api/guess', { word: S.cur, game_id: S.gameId }); }
  catch (e) { toast(e.message); shake(); S.busy = false; return; }
  const { record, state } = res;
  await revealRow(S.row, record.guess, record.pattern);
  S.history.push(record); S.game = state;
  S.row++; S.cur = '';
  renderPanel();
  if (state.done) {
    if (state.won) {
      toast(WIN_MSGS[S.history.length - 1], 2200);
      [...rowEl(S.row - 1).children].forEach((t, i) => setTimeout(() => t.classList.add('bounce'), i * 100));
    } else toast(state.answer.toUpperCase(), 6000);
  }
  S.busy = false;
}

function revealRow(r, word, pattern) {
  const tiles = rowEl(r).children;
  return new Promise(done => {
    [...tiles].forEach((t, i) => {
      setTimeout(() => {
        t.classList.add('flip');
        setTimeout(() => { t.classList.remove('filled'); t.classList.add(CLS[pattern[i]]); }, 250);
        if (i === COLS - 1) setTimeout(() => { updateKeys(word, pattern); done(); }, 520);
      }, i * 260);
    });
  });
}
function updateKeys(word, pattern) {
  [...word].forEach((ch, i) => {
    const p = pattern[i];
    if ((S.keys[ch] ?? -1) < p) S.keys[ch] = p;
    const el = $('#key-' + ch);
    el.classList.remove(...CLS); el.classList.add(CLS[S.keys[ch]]);
  });
}

/* ---------------- new game ---------------- */
async function newGame(answer) {
  const st = await api('/api/new', { answer: answer || '', answers_only: S.answersOnly });
  S.gameId = st.game_id; sessionStorage.setItem('wl-game', st.game_id);
  S.game = st; S.history = []; S.row = 0; S.cur = ''; S.keys = {};
  S.startTop = st.top; S.startN = st.n_remaining;
  buildBoard(); buildKeyboard();
  hideAnswer();
  renderPanel();
}
// restore this tab's game after a page refresh (no animation)
async function resumeGame(id) {
  const { state, history } = await api('/api/resume?id=' + encodeURIComponent(id));
  S.gameId = id; S.game = state; S.history = history; S.keys = {}; S.cur = '';
  S.row = history.length;
  buildBoard(); buildKeyboard(); hideAnswer();
  history.forEach((r, k) => {
    [...rowEl(k).children].forEach((t, i) => { t.textContent = r.guess[i]; t.classList.add(CLS[r.pattern[i]]); });
    updateKeys(r.guess, r.pattern);
  });
  S.startN = history.length ? history[0].n_before : state.n_remaining;
  renderPanel();
}
function hideAnswer() { $('#btn-reveal').classList.remove('shown'); $('#reveal-text').textContent = 'Answer'; }

/* ---------------- analysis panel ---------------- */
function renderPanel() {
  if (!S.game) return;
  if (S.tab === 'analysis') renderAnalysis();
  if (S.tab === 'list') renderList();
  if (S.tab === 'map') renderMap();
}

function tilesHtml(word, pattern, size = 'micro') {
  return [...word].map((c, i) => `<div class="tile ${size} ${CLS[pattern[i]]}">${c}</div>`).join('');
}

function suggestionTable(top) {
  return `<table class="sugg"><thead><tr><th>#</th><th>Word</th><th class="num">Expected answers left</th>
    <th class="num">Expected info</th><th></th></tr></thead><tbody>` +
    top.map((t, k) => `<tr data-word="${t.word}"><td>${k + 1}</td><td class="w">${t.word}</td>
      <td class="num">${fmt(t.exp_remaining, 2)}</td><td class="num">${fmt(t.exp_bits, 2)} bits</td>
      <td>${t.possible ? '<span class="badge ans">could be the answer</span>' : t.answer_list ? '' : '<span class="badge">guess-only</span>'}</td></tr>`).join('') +
    `</tbody></table>`;
}

function renderAnalysis() {
  const g = S.game, H = S.history;
  const used = H.length;
  let html = `<div class="tiles-row">
    <div class="stat"><div class="v">${g.n_remaining.toLocaleString()}</div><div class="l">possible answers left</div></div>
    <div class="stat"><div class="v">${g.consistent_guess_only.length.toLocaleString()}</div><div class="l">guess-only words that fit the clues</div></div>
    <div class="stat"><div class="v">${fmt(Math.log2(Math.max(g.n_remaining, 1)), 2)}</div><div class="l">bits of uncertainty left</div></div>
    <div class="stat"><div class="v">${used} / 6</div><div class="l">guesses used</div></div>
  </div>`;

  if (!g.done) {
    html += `<h3 class="sec">Best next guesses <span style="text-transform:none;letter-spacing:0;font-weight:400">— ranked by expected answers left (lower is better); click a row to find it on the 3D map</span></h3>`;
    html += suggestionTable(g.top);
  } else {
    html += `<div class="card">${g.won ? `Solved in <b>${used}</b>.` : 'Out of guesses.'} The answer was
      <span class="w">${esc(g.answer)}</span>.</div>`;
  }

  if (H.length) {
    html += `<h3 class="sec">Progress</h3><div class="chart-wrap">${remainingChart()}${bitsChart()}</div>`;
    html += `<h3 class="sec">Your guesses</h3>`;
    H.forEach((r, k) => { html += guessCard(r, k); });
  }
  const el = $('#tab-analysis'); el.innerHTML = html;
  el.querySelectorAll('tr[data-word]').forEach(tr => tr.addEventListener('click', () => locateWord(tr.dataset.word)));
  bindChartTips(el);
}

function guessCard(r, k) {
  const luck = r.actual_bits - r.exp_bits;
  const bestTxt = r.best.word === r.guess ? 'you picked the best guess' :
    `best was <span class="w">${r.best.word}</span> (${fmt(r.best.exp_remaining, 2)})`;
  const tag = r.n_after === 0 || r.pattern.every(p => p === 2) ? '<span class="badge ans">solved</span>'
    : r.was_possible ? '<span class="badge ans">could have been the answer</span>'
    : '<span class="badge warn">could not be the answer</span>';
  return `<div class="card">
    <div class="gcard-head"><span class="n">${k + 1}</span><div class="tiles">${tilesHtml(r.guess, r.pattern)}</div>
      ${tag}${r.answer_list ? '' : '<span class="badge">guess-only word</span>'}</div>
    <div class="metrics">
      <div class="metric"><div class="l">Possible answers</div><div class="v">${r.n_before.toLocaleString()} → ${r.n_after.toLocaleString()}</div>
        <div class="s">shrank ${fmt(r.n_before / Math.max(r.n_after, 1), 1)}×</div></div>
      <div class="metric"><div class="l">Expected answers left</div><div class="v">${fmt(r.exp_remaining, 2)}</div><div class="s">${bestTxt}</div></div>
      <div class="metric"><div class="l">Rank among ${r.total.toLocaleString()} allowed guesses</div><div class="v">#${r.rank.toLocaleString()}</div>
        <div class="s">better than ${fmt(r.better_than_pct, 1)}% of guesses</div>
        <div class="meter"><div style="width:${r.better_than_pct}%"></div></div></div>
      <div class="metric"><div class="l">Information gained</div><div class="v">${fmt(r.actual_bits, 2)} bits</div>
        <div class="s">expected ${fmt(r.exp_bits, 2)} bits ·
        <span class="${luck >= 0 ? 'pos' : 'neg'}">${luck >= 0 ? '+' : ''}${fmt(luck, 2)} ${luck >= 0 ? 'lucky' : 'unlucky'}</span></div></div>
    </div></div>`;
}

/* ---- charts (hand-built SVG) ---- */
const CH = { W: 480, H: 170, l: 44, r: 10, t: 16, b: 24 };
function remainingChart() {
  const vals = [S.history[0].n_before, ...S.history.map(r => r.n_after)];
  const labels = ['Start', ...S.history.map((r, k) => `${k + 1}`)];
  const max = Math.max(...vals), ly = v => Math.log10(Math.max(v, 1));
  const top = Math.ceil(ly(max) + 0.001);
  const pw = CH.W - CH.l - CH.r, ph = CH.H - CH.t - CH.b;
  const y = v => CH.t + ph - (ly(v) / top) * ph;
  const slot = pw / 7, bw = Math.min(34, slot * 0.6);
  let s = '';
  for (let e = 0; e <= top; e++) {
    const yy = y(10 ** e);
    s += `<line class="gridline" x1="${CH.l}" x2="${CH.W - CH.r}" y1="${yy}" y2="${yy}"/>
      <text class="axis-t" x="${CH.l - 6}" y="${yy + 4}" text-anchor="end">${(10 ** e).toLocaleString()}</text>`;
  }
  vals.forEach((v, i) => {
    const x = CH.l + slot * i + (slot - bw) / 2, yy = y(v), h = Math.max(2, CH.t + ph - yy);
    const tip = i === 0 ? `Start: ${v.toLocaleString()} possible answers` :
      `After guess ${i} (${S.history[i - 1].guess.toUpperCase()}): ${v.toLocaleString()} possible answer${v === 1 ? '' : 's'}`;
    s += `<path class="bar" fill="#5b8def" d="${barPath(x, CH.t + ph - h, bw, h)}"/>
      <rect class="hit" x="${CH.l + slot * i}" y="${CH.t}" width="${slot}" height="${ph}" data-tip="${esc(tip)}"/>
      <text class="val-t" x="${x + bw / 2}" y="${CH.t + ph - h - 4}" text-anchor="middle">${v.toLocaleString()}</text>
      <text class="axis-t" x="${x + bw / 2}" y="${CH.H - 6}" text-anchor="middle">${labels[i]}</text>`;
  });
  return `<div class="chart"><div class="t">Possible answers after each guess</div><div class="st">log scale</div>
    <svg viewBox="0 0 ${CH.W} ${CH.H}" preserveAspectRatio="none">${s}</svg></div>`;
}
function bitsChart() {
  const H = S.history;
  const max = Math.max(4, ...H.map(r => Math.max(r.actual_bits, r.exp_bits)));
  const top = Math.ceil(max / 2) * 2;
  const pw = CH.W - CH.l - CH.r, ph = CH.H - CH.t - CH.b;
  const y = v => CH.t + ph - (v / top) * ph;
  const slot = pw / 6, bw = Math.min(30, slot * 0.32);
  let s = '';
  for (let v = 0; v <= top; v += 2) {
    s += `<line class="gridline" x1="${CH.l}" x2="${CH.W - CH.r}" y1="${y(v)}" y2="${y(v)}"/>
      <text class="axis-t" x="${CH.l - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`;
  }
  H.forEach((r, i) => {
    const cx = CH.l + slot * i + slot / 2;
    const xe = cx - bw - 1, xa = cx + 1;
    const he = Math.max(2, CH.t + ph - y(r.exp_bits)), ha = Math.max(2, CH.t + ph - y(r.actual_bits));
    const tip = `Guess ${i + 1} (${r.guess.toUpperCase()}): expected ${fmt(r.exp_bits, 2)} bits, got ${fmt(r.actual_bits, 2)} bits`;
    s += `<path class="bar" fill="#5b8def" d="${barPath(xe, CH.t + ph - he, bw, he)}"/>
      <path class="bar" fill="#c98330" d="${barPath(xa, CH.t + ph - ha, bw, ha)}"/>
      <rect class="hit" x="${CH.l + slot * i}" y="${CH.t}" width="${slot}" height="${ph}" data-tip="${esc(tip)}"/>
      <text class="val-t" x="${xa + bw / 2}" y="${CH.t + ph - ha - 4}" text-anchor="middle">${fmt(r.actual_bits, 1)}</text>
      <text class="axis-t" x="${cx}" y="${CH.H - 6}" text-anchor="middle">${i + 1}</text>`;
  });
  return `<div class="chart"><div class="t">Information per guess</div><div class="st">bits (each bit halves the possible answers)</div>
    <svg viewBox="0 0 ${CH.W} ${CH.H}" preserveAspectRatio="none">${s}</svg>
    <div class="legend"><span><i style="background:#5b8def"></i>Expected</span><span><i style="background:#c98330"></i>Actual</span></div></div>`;
}
function barPath(x, y, w, h) { // rounded top (4px), square baseline
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}
function bindChartTips(root) {
  const tip = $('#tooltip');
  root.querySelectorAll('[data-tip]').forEach(el => {
    el.addEventListener('mousemove', e => {
      tip.textContent = el.dataset.tip; tip.classList.remove('hidden');
      tip.style.left = e.clientX + 14 + 'px'; tip.style.top = e.clientY + 12 + 'px';
    });
    el.addEventListener('mouseleave', () => tip.classList.add('hidden'));
  });
}

/* ---------------- word list ---------------- */
function renderList() {
  const g = S.game, f = $('#list-search').value.trim().toLowerCase();
  $('#list-guessonly').disabled = g.answers_only;
  const showGo = $('#list-guessonly').checked && !g.answers_only;
  const rem = new Set(g.remaining), go = new Set(g.consistent_guess_only);
  const match = i => !f || S.words[i].includes(f);
  const remL = g.remaining.filter(match);
  const goL = showGo ? g.consistent_guess_only.filter(match) : [];
  const elL = [];
  for (let i = 0; i < S.words.length; i++) {
    if (rem.has(i) || go.has(i) || !match(i)) continue;
    if (!showGo && !S.isAnswer[i]) continue;
    elL.push(i);
  }
  // eliminated: answer-list words first, then guess-only
  elL.sort((a, b) => (S.isAnswer[b] - S.isAnswer[a]) || (a - b));
  const chips = (arr, cls) => arr.map(i => `<span class="chip ${cls}${S.isAnswer[i] ? ' ans' : ''}" data-i="${i}">${S.words[i]}</span>`).join('');
  $('#list-body').innerHTML = `
    <p class="list-note">Green = still a possible answer · amber = fits every clue but is a guess-only word (not on the answer list) ·
      grey = eliminated. Click any word to find it on the 3D map.</p>
    <div class="lgroup"><h4><b>${remL.length.toLocaleString()}</b> possible answers</h4><div class="chips">${chips(remL, 'rem')}</div></div>
    ${showGo ? `<div class="lgroup"><h4><b>${goL.length.toLocaleString()}</b> guess-only words that fit the clues</h4><div class="chips">${chips(goL, 'go')}</div></div>` : ''}
    <div class="lgroup"><h4><b>${elL.length.toLocaleString()}</b> eliminated</h4><div class="chips">${chips(elL, 'el')}</div></div>`;
}

/* ---------------- 3D map ---------------- */
function ensureMap() {
  if (map) return map;
  map = new WordMap($('#map-wrap'), S.words, S.isAnswer, S.coords);
  return map;
}
function renderMap() {
  const m = ensureMap();
  const g = S.game;
  $('#map-go').disabled = g.answers_only;
  const info = m.update({
    remaining: g.remaining, guessOnly: g.consistent_guess_only, answersOnly: g.answers_only,
    guesses: g.guesses, answer: g.done ? S.index.get(g.answer) : null,
  });
  $('#map-info').innerHTML = info;
}
function locateWord(w) {
  w = (w || '').trim().toLowerCase();
  if (!S.index.has(w)) { toast('Not in word list'); return; }
  switchTab('map');
  map.locate(S.index.get(w));
}

/* ---------------- tabs & UI wiring ---------------- */
function switchTab(t) {
  S.tab = t;
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === t));
  ['analysis', 'list', 'map'].forEach(x => $('#tab-' + x).classList.toggle('hidden', x !== t));
  renderPanel();
  if (map) map.setActive(t === 'map' && S.compute);
}
function setCompute(on) {
  S.compute = on; localStorage.setItem('wl-compute', on ? '1' : '0');
  document.body.classList.toggle('compute', on);
  $('#compute-toggle').checked = on;
  if (on) renderPanel();
  if (map) map.setActive(on && S.tab === 'map');
}
const modalOpen = () => [...document.querySelectorAll('.modal')].some(m => !m.classList.contains('hidden'));
function openModal(id) { $(id).classList.remove('hidden'); }
function closeModals() { document.querySelectorAll('.modal').forEach(m => m.classList.add('hidden')); }

function wire() {
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') return closeModals();
    if (modalOpen() || e.target.tagName === 'INPUT' || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (k === 'Enter' || k === 'Backspace' || /^[a-z]$/.test(k)) { e.preventDefault(); handleKey(k); }
  });
  $('#compute-toggle').addEventListener('change', e => setCompute(e.target.checked));
  document.querySelectorAll('.tabs button').forEach(b => b.addEventListener('click', () => switchTab(b.dataset.tab)));
  $('#btn-help').onclick = () => openModal('#modal-help');
  $('#btn-new').onclick = () => { $('#new-err').textContent = ''; $('#new-secret').value = ''; openModal('#modal-new'); };
  document.querySelectorAll('[data-close]').forEach(b => b.onclick = closeModals);
  document.querySelectorAll('.modal').forEach(m => m.addEventListener('click', e => { if (e.target === m) closeModals(); }));
  $('#new-random').onclick = async () => { closeModals(); await newGame(); toast('New random word'); };
  $('#secret-eye').onclick = () => { const i = $('#new-secret'); i.type = i.type === 'password' ? 'text' : 'password'; };
  const startCustom = async () => {
    const w = $('#new-secret').value.trim().toLowerCase();
    if (!/^[a-z]{5}$/.test(w)) { $('#new-err').textContent = 'Enter a 5-letter word'; return; }
    if (!S.index.has(w)) { $('#new-err').textContent = 'That word is not in the allowed word list'; return; }
    if (S.answersOnly && !S.isAnswer[S.index.get(w)]) { $('#new-err').textContent = 'Answers-only mode: pick a word from the answer list'; return; }
    try { await newGame(w); } catch (e) { $('#new-err').textContent = e.message; return; }
    $('#new-secret').value = ''; $('#new-secret').type = 'password';
    closeModals();
    toast(S.isAnswer[S.index.get(w)] ? 'Answer set and hidden' : 'Answer set and hidden (note: it is a guess-only word)', 2200);
  };
  $('#new-custom').onclick = startCustom;
  $('#new-secret').addEventListener('keydown', e => { if (e.key === 'Enter') startCustom(); });
  $('#btn-reveal').onclick = async () => {
    const b = $('#btn-reveal');
    if (b.classList.contains('shown')) return hideAnswer();
    const { answer } = await api('/api/reveal?id=' + encodeURIComponent(S.gameId));
    if (!answer) return;
    b.classList.add('shown'); $('#reveal-text').textContent = answer.toUpperCase();
  };

  let listTimer;
  $('#list-search').addEventListener('input', () => { clearTimeout(listTimer); listTimer = setTimeout(renderList, 120); });
  $('#list-guessonly').addEventListener('change', renderList);
  $('#list-body').addEventListener('click', e => { const c = e.target.closest('.chip'); if (c) locateWord(S.words[+c.dataset.i]); });

  $('#map-find').onclick = () => locateWord($('#map-search').value);
  $('#map-search').addEventListener('keydown', e => { if (e.key === 'Enter') locateWord($('#map-search').value); });
  $('#map-focus').onclick = () => map?.focusRemaining();
  $('#map-reset').onclick = () => map?.resetView();
  $('#map-elim').onchange = e => { map?.setOptions({ showElim: e.target.checked }); };
  $('#map-nb').onchange = e => map?.setNearby(e.target.checked);
  document.querySelectorAll('input[name=guess-set]').forEach(r => {
    r.checked = (r.value === 'answers') === S.answersOnly;
    r.onchange = () => { S.answersOnly = r.value === 'answers' && r.checked; localStorage.setItem('wl-answers-only', S.answersOnly ? '1' : '0'); };
  });
  $('#map-go').onchange = e => { map?.setOptions({ showGo: e.target.checked }); if (map) $('#map-info').innerHTML = map.info; };
  $('#map-rotate').onchange = e => map?.setAutoRotate(e.target.checked);
  $('#map-thresh').onchange = e => { map?.setOptions({ threshold: Math.max(0, +e.target.value || 0) }); if (map) $('#map-info').innerHTML = map.info; };
}

async function init() {
  buildBoard(); buildKeyboard(); wire();
  await loadWords('data/words.json');
  const d = await api('/api/words');
  S.words = d.words; S.isAnswer = [...d.is_answer].map(c => c === '1'); S.coords = d.coords;
  S.words.forEach((w, i) => S.index.set(w, i));
  setCompute(S.compute);
  const saved = sessionStorage.getItem('wl-game');
  if (saved) { try { return await resumeGame(saved); } catch (e) { /* expired: start fresh */ } }
  await newGame();
}
init();
