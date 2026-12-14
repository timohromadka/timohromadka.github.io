// Ergonomic scoring model. Lower score = better (easier / faster to execute).
//
//   score = Σ moveCost(move)  +  regripPenalty × (#grip changes)
//
//   moveCost(move) = letterCost[letter] × (half turn ? halfTurnMultiplier : 1)
//                                       × (prime ? primeMultiplier : 1)
//
// A "grip change" is counted when the sequence switches between moves turning
// about the x axis (R, L, M, r, l) and moves turning about the z axis
// (F, B, S, f, b). U/D-axis moves (U, D, E, u, d) can be done from either grip,
// so they don't trigger or reset this counter.

import { MOVES } from './cube.js';

export const DEFAULT_WEIGHTS = {
  letterCost: {
    R: 1.0, U: 1.0, D: 1.3, F: 1.5, L: 1.6, B: 2.5,
    r: 1.1, u: 1.6, d: 1.8, f: 2.2, l: 1.8, b: 3.0,
    M: 1.4, E: 2.2, S: 2.2,
  },
  halfTurnMultiplier: 1.4,
  primeMultiplier: 1.0,
  regripPenalty: 0.8,
};

export const LETTER_DESCRIPTIONS = {
  R: 'Right hand, home grip', U: 'Index finger flicks', D: 'Ring finger / wrist', F: 'Thumb or index, often awkward',
  L: 'Left hand, slower for most', B: 'Usually needs a regrip', r: 'Like R, slightly heavier', u: 'Two-layer U, awkward',
  d: 'Two-layer D, awkward', f: 'Two-layer F, awkward', l: 'Left wide', b: 'Very awkward', M: 'Ring finger flick',
  E: 'Awkward slice', S: 'Awkward slice',
};

export function moveCost(id, w) {
  const m = MOVES[id];
  let c = w.letterCost[m.letter] ?? 3;
  if (m.amount === 2) c *= w.halfTurnMultiplier;
  if (m.amount === 3) c *= w.primeMultiplier;
  return c;
}

export function scoreSequence(ids, w) {
  let total = 0;
  let regrips = 0;
  let gripAxis = null;
  for (const id of ids) {
    total += moveCost(id, w);
    const ax = MOVES[id].axis;
    if (ax === 'x' || ax === 'z') {
      if (gripAxis !== null && gripAxis !== ax) regrips++;
      gripAxis = ax;
    }
  }
  return { score: total + regrips * w.regripPenalty, moveTotal: total, regrips };
}
