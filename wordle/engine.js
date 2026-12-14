// In-browser engine: a port of the Python server (engine.py + play.py), so the page runs as a static site.
// Pattern encoding: base 3, digit j (least significant = position 0) is 0 grey, 1 yellow, 2 green.

const WIN = 242;
const POW3 = [1, 3, 9, 27, 81];
const SAVE_KEY = 'wl-game-v2';

let W = null; // { words, isAnswer, index, L, answerIdx, openEr, openEn }

export async function loadWords(url) {
  const d = await (await fetch(url)).json();
  const n = d.words.length;
  const L = new Uint8Array(n * 5);
  d.words.forEach((w, i) => { for (let j = 0; j < 5; j++) L[i * 5 + j] = w.charCodeAt(j) - 97; });
  const isAnswer = [...d.is_answer].map(c => c === '1');
  const answerIdx = Int32Array.from(isAnswer.flatMap((a, i) => a ? [i] : []));
  const index = new Map(d.words.map((w, i) => [w, i]));
  W = { words: d.words, isAnswer, index, L, answerIdx, coords: d.coords,
        openEr: Float64Array.from(d.open_er), openEn: Float64Array.from(d.open_en) };
  return W;
}

const cnt = new Int8Array(26);
export function pattern(g, a) {
  const L = W.L, go = g * 5, ao = a * 5;
  let res = 0;
  cnt.fill(0);
  for (let j = 0; j < 5; j++) if (L[go + j] !== L[ao + j]) cnt[L[ao + j]]++;
  for (let j = 0; j < 5; j++) {
    const c = L[go + j];
    if (c === L[ao + j]) res += 2 * POW3[j];
    else if (cnt[c] > 0) { cnt[c]--; res += POW3[j]; }
  }
  return res;
}
const decode = p => [0, 1, 2, 3, 4].map(j => Math.floor(p / POW3[j]) % 3);

function score(rows, cand) {
  const G = rows.length, n = cand.length;
  const er = new Float64Array(G), en = new Float64Array(G), counts = new Int32Array(243);
  for (let r = 0; r < G; r++) {
    counts.fill(0);
    const g = rows[r];
    for (let k = 0; k < n; k++) counts[pattern(g, cand[k])]++;
    let sq = 0, h = 0;
    for (let p = 0; p < 243; p++) {
      const c = counts[p];
      if (c) { sq += c * c; const q = c / n; h -= q * Math.log2(q); }
    }
    er[r] = sq / n; en[r] = h;
  }
  return [er, en];
}

class Game {
  constructor(answer, custom, answersOnly) {
    this.answer = answer; this.custom = custom; this.answersOnly = answersOnly;
    this.rows = answersOnly ? W.answerIdx : Int32Array.from(W.words, (_, i) => i);
    this.rowOf = new Map(); this.rows.forEach((w, k) => this.rowOf.set(w, k));
    const aw = W.index.get(answer);
    this.poolIsDefault = W.isAnswer[aw];
    // candidate words (indices into W.words): the official answers, plus a guess-only custom answer
    this.cand = this.poolIsDefault ? Int32Array.from(W.answerIdx) : Int32Array.from([...W.answerIdx, aw]);
    this.consistent = new Uint8Array(W.words.length).fill(1);
    this.guesses = []; this.history = []; this.done = false; this.won = false; this._scores = null;
  }

  scores() {
    if (!this._scores) {
      if (this.poolIsDefault && this.guesses.length === 0) {
        this._scores = [Float64Array.from(this.rows, r => W.openEr[r]), Float64Array.from(this.rows, r => W.openEn[r])];
      } else this._scores = score(this.rows, this.cand);
    }
    return this._scores;
  }

  top(k = 10) {
    const [er, en] = this.scores();
    const candSet = new Set(this.cand);
    const order = Array.from(this.rows.keys());
    // same order as numpy lexsort((-ent, ~cand, exp_rem)): exp_rem, then possible answers first, then entropy
    order.sort((a, b) => (er[a] - er[b]) || (candSet.has(this.rows[b]) - candSet.has(this.rows[a])) || (en[b] - en[a]) || (a - b));
    return order.slice(0, k).map(r => {
      const w = this.rows[r];
      return { word: W.words[w], exp_remaining: +er[r].toFixed(2), exp_bits: +en[r].toFixed(3),
               possible: candSet.has(w), answer_list: W.isAnswer[w] };
    });
  }

  allowed(word) {
    const i = W.index.get(word);
    return i !== undefined && (!this.answersOnly || W.isAnswer[i]);
  }

  state() {
    const rem = Array.from(this.cand), remSet = new Set(rem), go = [];
    if (!this.answersOnly)
      for (let i = 0; i < W.words.length; i++) if (this.consistent[i] && !W.isAnswer[i] && !remSet.has(i)) go.push(i);
    return {
      remaining: rem, consistent_guess_only: go, n_remaining: rem.length,
      top: this.done ? [] : this.top(), guesses: this.guesses.map(g => W.index.get(g)),
      done: this.done, won: this.won, answer: this.done ? this.answer : null,
      custom: this.custom, answers_only: this.answersOnly,
    };
  }

  guess(word) {
    const gi = W.index.get(word), aw = W.index.get(this.answer);
    const [er, en] = this.scores();
    const nBefore = this.cand.length, gr = this.rowOf.get(gi), my = er[gr];
    let lower = 0, higher = 0;
    for (let r = 0; r < er.length; r++) { if (er[r] < my - 1e-9) lower++; else if (er[r] > my + 1e-9) higher++; }
    const best = this.top(1)[0];
    const wasPossible = this.cand.includes(gi);
    const pat = pattern(gi, aw);
    this.cand = this.cand.filter(c => pattern(gi, c) === pat);
    for (let i = 0; i < W.words.length; i++) if (this.consistent[i] && pattern(gi, i) !== pat) this.consistent[i] = 0;
    this._scores = null;
    const nAfter = this.cand.length;
    this.guesses.push(word);
    if (pat === WIN) this.done = this.won = true;
    else if (this.guesses.length >= 6) this.done = true;
    const rec = {
      guess: word, pattern: decode(pat), n_before: nBefore, n_after: nAfter,
      exp_remaining: +my.toFixed(2), exp_bits: +en[gr].toFixed(3),
      actual_bits: +Math.log2(nBefore / Math.max(nAfter, 1)).toFixed(3),
      rank: lower + 1, total: er.length, better_than_pct: +(higher / (er.length - 1) * 100).toFixed(2),
      best, was_possible: wasPossible, answer_list: W.isAnswer[gi],
    };
    this.history.push(rec);
    return rec;
  }
}

/* ---- the old HTTP API, answered locally; the game is saved per tab so a refresh resumes it ---- */
let game = null;
const save = () => sessionStorage.setItem(SAVE_KEY, JSON.stringify(
  { answer: game.answer, custom: game.custom, answersOnly: game.answersOnly, guesses: game.guesses }));

function err(msg) { throw new Error(msg); }

export async function api(path, body) {
  await new Promise(r => setTimeout(r)); // let the UI paint before heavy work
  const url = new URL(path, location.href);
  if (url.pathname.endsWith('/api/words'))
    return { words: W.words, is_answer: W.isAnswer.map(a => a ? '1' : '0').join(''), coords: W.coords };
  if (url.pathname.endsWith('/api/reveal')) return { answer: game ? game.answer : null };
  if (url.pathname.endsWith('/api/resume')) {
    const s = JSON.parse(sessionStorage.getItem(SAVE_KEY) || 'null');
    if (!s || !W.index.has(s.answer)) err('no such game');
    game = new Game(s.answer, s.custom, s.answersOnly);
    for (const g of s.guesses) if (!game.done && game.allowed(g)) game.guess(g);
    return { state: { ...game.state(), game_id: 'local' }, history: game.history };
  }
  if (url.pathname.endsWith('/api/new')) {
    const ans = (body.answer || '').trim().toLowerCase(), only = !!body.answers_only;
    if (ans) {
      if (!W.index.has(ans)) err('That word is not in the allowed word list');
      if (only && !W.isAnswer[W.index.get(ans)]) err('In answers-only mode the answer must be on the answer list');
      game = new Game(ans, true, only);
    } else {
      game = new Game(W.words[W.answerIdx[Math.floor(Math.random() * W.answerIdx.length)]], false, only);
    }
    save();
    return { ...game.state(), game_id: 'local' };
  }
  if (url.pathname.endsWith('/api/guess')) {
    const word = (body.word || '').trim().toLowerCase();
    if (!game) err('Game expired - start a new one');
    if (game.done) err('Game is over');
    if (word.length !== 5 || !W.index.has(word)) err('Not in word list');
    if (!game.allowed(word)) err('Not in answer list');
    const rec = game.guess(word);
    save();
    return { record: rec, state: game.state() };
  }
  err('not found');
}
