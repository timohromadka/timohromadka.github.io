// Commutator search engine.
//
// Every algorithm we look for has the shape   C [P, Q] C'   where
//   [P, Q] = P Q P' Q'  is the "core" commutator,
//   one of P/Q is the insert (1 move, or 3 moves "a b a'"),
//   the other is the interchange (1 move),
//   C is a setup of 0..3 moves.
//
// Key observation: conjugating by C does not change *what* the core does,
// only *where*. If the core sends sticker s -> d, then C [P,Q] C' sends
// C⁻¹(s) -> C⁻¹(d). So instead of simulating every (setup × core) pair we:
//
//   1. Simulate each core once, keep the ones that 3-cycle corners and/or
//      edges (with centres untouched), and index them by the exact sticker
//      mapping they perform on the cycled piece type.
//   2. For a query, push the wanted sticker mapping through each setup C
//      (only 6–15 stickers, not the whole cube), and look the resulting
//      mapping up in the index.  ~O(#setups) dictionary lookups.

import {
  MOVES, N_STICKERS, PIECES, PIECE_OF, pieceStickersFrom, pieceType,
  compose, invert, identity, simplify, invertSequence, formatMoves,
} from './cube.js';
import { scoreSequence } from './scoring.js';

const FACE_PAIR_FIRST = new Set(['R', 'U', 'F']); // canonical order for parallel face pairs: R L, U D, F B

function analyse(perm) {
  // Returns null if any centre moves; otherwise moved piece counts + keys.
  let corners = new Set();
  let edges = new Set();
  let cornerKey = '';
  let edgeKey = '';
  for (let i = 0; i < N_STICKERS; i++) {
    if (perm[i] === i) continue;
    const p = PIECES[PIECE_OF[i]];
    if (p.type === 'center') return null;
    if (p.type === 'corner') { corners.add(p.id); cornerKey += i + '>' + perm[i] + ','; }
    else { edges.add(p.id); edgeKey += i + '>' + perm[i] + ','; }
  }
  return { nCorners: corners.size, nEdges: edges.size, cornerKey, edgeKey };
}

export class CommutatorIndex {
  /** families: subset of ['face', 'wide', 'slice'] */
  constructor(families = ['face', 'wide', 'slice'], maxDepth = 3) {
    const t0 = performance.now();
    this.families = families;
    this.moves = MOVES.filter((m) => families.includes(m.family)).map((m) => m.id);
    this.buildCores();
    const t1 = performance.now();
    this.buildSetups(maxDepth);
    const t2 = performance.now();
    this.stats = {
      cores: this.cores.length, coresExamined: this.coresExamined,
      setups: this.setups.length, coreMs: t1 - t0, setupMs: t2 - t1,
    };
  }

  buildCores() {
    const moves = this.moves;
    const inserts = [];
    for (const a of moves) inserts.push([a]);
    for (const a of moves) for (const b of moves) {
      if (MOVES[a].axis === MOVES[b].axis) continue; // a b a' would just be b
      inserts.push([a, b, invertSequence([a])[0]]);
    }

    this.cores = [];
    this.cornerIndex = new Map();
    this.edgeIndex = new Map();
    this.doubleIndex = new Map();
    const add = (map, key, idx) => { const l = map.get(key); if (l) l.push(idx); else map.set(key, [idx]); };

    const perms = new Map(); // memoised sequence perms
    const permOf = (ids) => {
      const k = ids.join(',');
      let p = perms.get(k);
      if (!p) { p = identity(); for (const id of ids) p = compose(p, MOVES[id].perm); perms.set(k, p); }
      return p;
    };

    const tmp1 = new Uint8Array(N_STICKERS), tmp2 = new Uint8Array(N_STICKERS), tmp3 = new Uint8Array(N_STICKERS);
    const pInv = new Uint8Array(N_STICKERS), qInv = new Uint8Array(N_STICKERS);
    let examined = 0;

    for (const ins of inserts) {
      const insPerm = permOf(ins);
      for (const c of moves) {
        if (ins.length === 1 && MOVES[ins[0]].axis === MOVES[c].axis) continue; // commute -> identity
        const chPerm = MOVES[c].perm;
        for (const order of [0, 1]) { // 0: [insert, interchange]  1: [interchange, insert]
          examined++;
          const P = order === 0 ? insPerm : chPerm;
          const Q = order === 0 ? chPerm : insPerm;
          invert(P, pInv); invert(Q, qInv);
          compose(P, Q, tmp1); compose(tmp1, pInv, tmp2); compose(tmp2, qInv, tmp3);
          const a = analyse(tmp3);
          if (!a) continue;
          const isCornerCycle = a.nCorners === 3;
          const isEdgeCycle = a.nEdges === 3;
          if (!isCornerCycle && !isEdgeCycle) continue;

          const Pids = order === 0 ? ins : [c];
          const Qids = order === 0 ? [c] : ins;
          const raw = [...Pids, ...Qids, ...invertSequence(Pids), ...invertSequence(Qids)];
          const idx = this.cores.length;
          this.cores.push({
            P: Pids, Q: Qids, raw, simplified: simplify(raw),
            nCorners: a.nCorners, nEdges: a.nEdges,
          });
          if (isCornerCycle) add(this.cornerIndex, a.cornerKey, idx);
          if (isEdgeCycle) add(this.edgeIndex, a.edgeKey, idx);
          if (isCornerCycle && isEdgeCycle) add(this.doubleIndex, a.cornerKey + '|' + a.edgeKey, idx);
        }
      }
    }
    this.coresExamined = examined;
  }

  buildSetups(maxDepth) {
    const moves = this.moves;
    const seen = new Map();
    this.setups = [];
    const push = (ids, perm) => {
      let k = '';
      for (let i = 0; i < N_STICKERS; i++) k += String.fromCharCode(48 + perm[i]);
      if (seen.has(k)) return false;
      seen.set(k, true);
      this.setups.push({ ids, depth: ids.length, perm });
      return true;
    };
    push([], identity());
    let frontier = [this.setups[0]];
    for (let depth = 1; depth <= maxDepth; depth++) {
      const next = [];
      for (const s of frontier) {
        const last = s.ids.length ? MOVES[s.ids[s.ids.length - 1]] : null;
        const prev = s.ids.length > 1 ? MOVES[s.ids[s.ids.length - 2]] : null;
        for (const id of moves) {
          const m = MOVES[id];
          if (last && last.axis === m.axis) {
            // only allow "R L", "U D", "F B" style pairs (in canonical order)
            if (!(last.family === 'face' && m.family === 'face' && FACE_PAIR_FIRST.has(last.letter) && last.letter !== m.letter)) continue;
            if (prev && prev.axis === m.axis) continue;
          }
          const perm = compose(s.perm, m.perm);
          if (push([...s.ids, id], perm)) next.push(this.setups[this.setups.length - 1]);
        }
      }
      frontier = next;
    }
  }

  /**
   * @param {object} q
   *   mode: 'corners' | 'edges' | 'double'
   *   corner: {buffer, t1, t2} sticker ids (for corners/double)
   *   edge:   {buffer, t1, t2} sticker ids (for edges/double)
   *   pure: boolean   (only allow moving the selected pieces)
   *   maxDepth: 0..3
   *   weights: scoring weights
   *   topK: number of results to return
   */
  search(q) {
    const t0 = performance.now();
    const wanted = {};
    if (q.mode !== 'edges') wanted.corner = cycleMapping(q.corner);
    if (q.mode !== 'corners') wanted.edge = cycleMapping(q.edge);
    const index = q.mode === 'corners' ? this.cornerIndex : q.mode === 'edges' ? this.edgeIndex : this.doubleIndex;
    const topK = q.topK ?? 300;

    const kept = new Map(); // simplified string -> result
    let threshold = Infinity;
    let candidates = 0;
    const uniqueHashes = new Set();
    let pureCount = 0;

    const prune = () => {
      const arr = [...kept.values()].sort(compareResults);
      kept.clear();
      for (const r of arr.slice(0, topK)) kept.set(r.key, r);
      if (arr.length >= topK) threshold = arr[topK - 1].score;
    };

    for (const s of this.setups) {
      if (s.depth > q.maxDepth) continue;
      const key = (wanted.corner ? mappedKey(wanted.corner, s.perm) : '') +
        (q.mode === 'double' ? '|' : '') +
        (wanted.edge ? mappedKey(wanted.edge, s.perm) : '');
      const hits = index.get(key);
      if (!hits) continue;
      const setupInv = invertSequence(s.ids);
      for (const ci of hits) {
        const core = this.cores[ci];
        const isPure = q.mode === 'double' || (q.mode === 'corners' ? core.nEdges === 0 : core.nCorners === 0);
        if (q.pure && !isPure) continue;
        candidates++;
        const simplified = simplify([...s.ids, ...core.simplified, ...setupInv]);
        const h = hashIds(simplified);
        if (!uniqueHashes.has(h)) { uniqueHashes.add(h); if (isPure) pureCount++; }
        const sc = scoreSequence(simplified, q.weights);
        if (sc.score > threshold) continue;
        const k = simplified.join(',');
        const existing = kept.get(k);
        if (existing && existing.setup.length <= s.ids.length) continue;
        kept.set(k, {
          key: k, setup: s.ids, P: core.P, Q: core.Q,
          original: [...s.ids, ...core.raw, ...setupInv], simplified,
          score: sc.score, moveTotal: sc.moveTotal, regrips: sc.regrips, pure: isPure,
        });
        if (kept.size >= topK * 4) prune();
      }
    }
    prune();
    const results = [...kept.values()].sort(compareResults).slice(0, topK);
    return {
      results: results.map(decorate),
      stats: {
        candidates, unique: uniqueHashes.size, uniquePure: pureCount,
        setupsScanned: this.setups.filter((s) => s.depth <= q.maxDepth).length,
        ms: performance.now() - t0,
      },
    };
  }
}

function compareResults(a, b) {
  return a.score - b.score || a.simplified.length - b.simplified.length || a.setup.length - b.setup.length;
}

// 53-bit hash (two independent 32-bit FNV-style hashes) so counting ~10^6 unique
// algorithms without storing their strings has a negligible collision chance.
function hashIds(ids) {
  let h1 = 2166136261, h2 = 0x9747b28c;
  for (const id of ids) {
    h1 ^= id + 1; h1 = Math.imul(h1, 16777619);
    h2 ^= id + 7; h2 = Math.imul(h2, 0x5bd1e995); h2 ^= h2 >>> 15;
  }
  return (h1 >>> 0) * 0x200000 + ((h2 >>> 0) & 0x1fffff);
}

/** Sticker mapping of a 3-cycle buffer -> t1 -> t2 -> buffer (sticker at buffer goes to t1). */
export function cycleMapping({ buffer, t1, t2 }) {
  const B = pieceStickersFrom(buffer), T1 = pieceStickersFrom(t1), T2 = pieceStickersFrom(t2);
  const pairs = [];
  for (let k = 0; k < B.length; k++) {
    pairs.push([B[k], T1[k]], [T1[k], T2[k]], [T2[k], B[k]]);
  }
  return pairs;
}

/** Push a mapping (s -> d) through setup perm C: C(s) -> C(d); build the canonical key. */
function mappedKey(pairs, perm) {
  const mapped = pairs.map(([s, d]) => [perm[s], perm[d]]).sort((a, b) => a[0] - b[0]);
  let k = '';
  for (const [s, d] of mapped) k += s + '>' + d + ',';
  return k;
}

function decorate(r) {
  const core = `[${formatMoves(r.P)}, ${formatMoves(r.Q)}]`;
  const notation = r.setup.length ? `[${formatMoves(r.setup)} : ${core}]` : core;
  return {
    notation, setup: r.setup, original: r.original, simplified: r.simplified,
    originalText: formatMoves(r.original), simplifiedText: formatMoves(r.simplified),
    cancelled: r.original.length !== r.simplified.length,
    score: r.score, moveTotal: r.moveTotal, regrips: r.regrips, pure: r.pure,
    length: r.simplified.length,
  };
}

/** Independent check by full simulation: does `ids` perform the wanted cycles (and purity)? */
export function verify(ids, q) {
  let p = identity();
  for (const id of ids) p = compose(p, MOVES[id].perm);
  const pairs = [];
  if (q.mode !== 'edges') pairs.push(...cycleMapping(q.corner));
  if (q.mode !== 'corners') pairs.push(...cycleMapping(q.edge));
  for (const [s, d] of pairs) if (p[s] !== d) return { ok: false, pure: false };
  const touched = new Set(pairs.map(([s]) => s));
  let pure = true;
  for (let i = 0; i < N_STICKERS; i++) {
    if (touched.has(i) || p[i] === i) continue;
    if (pieceType(i) === 'center') return { ok: false, pure: false };
    pure = false;
  }
  return { ok: true, pure };
}
