// Cube model: stickers, pieces, moves, sequence simplification.
//
// Coordinates: x = right, y = up, z = front (towards the solver).
// Faces are ordered U R F D L B; sticker index = face * 9 + row * 3 + col,
// with each face viewed from outside in the standard net orientation.
//
// Permutations are in "push" form: perm[i] = position that the sticker
// currently at position i moves to.

export const FACES = ['U', 'R', 'F', 'D', 'L', 'B'];
export const FACE_NORMALS = {
  U: [0, 1, 0], R: [1, 0, 0], F: [0, 0, 1],
  D: [0, -1, 0], L: [-1, 0, 0], B: [0, 0, -1],
};
export const N_STICKERS = 54;

function stickerPos(face, r, c) {
  switch (face) {
    case 'U': return [c - 1, 1, r - 1];
    case 'D': return [c - 1, -1, 1 - r];
    case 'F': return [c - 1, 1 - r, 1];
    case 'B': return [1 - c, 1 - r, -1];
    case 'R': return [1, 1 - r, 1 - c];
    case 'L': return [-1, 1 - r, c - 1];
  }
}

const key = (p, n) => `${p.join(',')}|${n.join(',')}`;

// ---------- stickers ----------
export const STICKERS = []; // {index, face, pos, normal}
const stickerByKey = new Map();
FACES.forEach((face, f) => {
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
    const s = { index: f * 9 + r * 3 + c, face, pos: stickerPos(face, r, c), normal: FACE_NORMALS[face] };
    STICKERS.push(s);
    stickerByKey.set(key(s.pos, s.normal), s.index);
  }
});
export const stickerAt = (pos, normal) => stickerByKey.get(key(pos, normal));

// ---------- pieces ----------
const det3 = (a, b, c) =>
  a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);

export const PIECES = []; // {id, type: 'corner'|'edge'|'center', pos, stickers: [...] (corners clockwise)}
export const PIECE_OF = new Array(N_STICKERS); // sticker -> piece id
{
  const byPos = new Map();
  for (const s of STICKERS) {
    const k = s.pos.join(',');
    if (!byPos.has(k)) byPos.set(k, []);
    byPos.get(k).push(s.index);
  }
  const faceOrder = (i) => 'UDFBRL'.indexOf(STICKERS[i].face);
  for (const [, list] of byPos) {
    const pos = STICKERS[list[0]].pos;
    const type = list.length === 3 ? 'corner' : list.length === 2 ? 'edge' : 'center';
    let stickers = [...list].sort((a, b) => faceOrder(a) - faceOrder(b));
    if (type === 'corner') {
      // clockwise (seen from outside) <=> det(n0, n1, n2) < 0
      const [a, b, c] = stickers;
      if (det3(STICKERS[a].normal, STICKERS[b].normal, STICKERS[c].normal) > 0) stickers = [a, c, b];
    }
    const id = PIECES.length;
    PIECES.push({ id, type, pos, stickers });
    for (const s of stickers) PIECE_OF[s] = id;
  }
}
export const pieceType = (sticker) => PIECES[PIECE_OF[sticker]].type;

/** Stickers of the sticker's piece, starting at the given sticker (corners keep clockwise order). */
export function pieceStickersFrom(sticker) {
  const st = PIECES[PIECE_OF[sticker]].stickers;
  const i = st.indexOf(sticker);
  return st.slice(i).concat(st.slice(0, i));
}

// Conventional naming order: U/D first, then F/B, then R/L  (UFR, DBL, UF, FR ...)
const NAME_ORDER = (f) => 'UDFBRL'.indexOf(f) >> 1;
const faceLetters = (sticker) => PIECES[PIECE_OF[sticker]].stickers.map((s) => STICKERS[s].face);

/** Piece name, e.g. "UFR". */
export function pieceName(sticker) {
  return faceLetters(sticker).sort((a, b) => NAME_ORDER(a) - NAME_ORDER(b)).join('');
}
/** Sticker name: the sticker's face first, then the rest in conventional order, e.g. "RUF", "FUR", "UFR". */
export function stickerName(sticker) {
  const own = STICKERS[sticker].face;
  return own + faceLetters(sticker).filter((f) => f !== own).sort((a, b) => NAME_ORDER(a) - NAME_ORDER(b)).join('');
}

// ---------- moves ----------
// Each move "letter" rotates a set of layers about an axis. `sign` is the
// rotation direction (in quarter turns, right-hand rule about +axis) of a
// clockwise turn of that letter.
const AXIS_INDEX = { x: 0, y: 1, z: 2 };
export const LETTERS = {
  U: { axis: 'y', layers: [1], sign: -1, family: 'face' },
  D: { axis: 'y', layers: [-1], sign: 1, family: 'face' },
  R: { axis: 'x', layers: [1], sign: -1, family: 'face' },
  L: { axis: 'x', layers: [-1], sign: 1, family: 'face' },
  F: { axis: 'z', layers: [1], sign: -1, family: 'face' },
  B: { axis: 'z', layers: [-1], sign: 1, family: 'face' },
  u: { axis: 'y', layers: [1, 0], sign: -1, family: 'wide' },
  d: { axis: 'y', layers: [-1, 0], sign: 1, family: 'wide' },
  r: { axis: 'x', layers: [1, 0], sign: -1, family: 'wide' },
  l: { axis: 'x', layers: [-1, 0], sign: 1, family: 'wide' },
  f: { axis: 'z', layers: [1, 0], sign: -1, family: 'wide' },
  b: { axis: 'z', layers: [-1, 0], sign: 1, family: 'wide' },
  M: { axis: 'x', layers: [0], sign: 1, family: 'slice' },
  E: { axis: 'y', layers: [0], sign: 1, family: 'slice' },
  S: { axis: 'z', layers: [0], sign: -1, family: 'slice' },
  x: { axis: 'x', layers: [-1, 0, 1], sign: -1, family: 'rotation' },
  y: { axis: 'y', layers: [-1, 0, 1], sign: -1, family: 'rotation' },
  z: { axis: 'z', layers: [-1, 0, 1], sign: -1, family: 'rotation' },
};
export const LETTER_LIST = Object.keys(LETTERS);

/** Rotate integer vector v by q quarter turns (counter-clockwise, right-hand rule) about axis. */
export function rotateVec(v, axis, q) {
  q = ((q % 4) + 4) % 4;
  let [x, y, z] = v;
  for (let i = 0; i < q; i++) {
    if (axis === 'x') [y, z] = [-z, y];
    else if (axis === 'y') [z, x] = [-x, z];
    else[x, y] = [-y, x];
  }
  return [x, y, z];
}

// A move is encoded as an integer id: letterIndex * 3 + (amount - 1),
// where amount 1 = clockwise, 2 = half turn, 3 = counter-clockwise.
export const MOVES = []; // {id, letter, amount, name, axis, family, perm}
for (const letter of LETTER_LIST) {
  const def = LETTERS[letter];
  for (let amount = 1; amount <= 3; amount++) {
    const q = def.sign * amount;
    const perm = new Uint8Array(N_STICKERS);
    for (const s of STICKERS) {
      if (def.layers.includes(s.pos[AXIS_INDEX[def.axis]])) {
        perm[s.index] = stickerAt(rotateVec(s.pos, def.axis, q), rotateVec(s.normal, def.axis, q));
      } else perm[s.index] = s.index;
    }
    const name = letter + (amount === 1 ? '' : amount === 2 ? '2' : "'");
    MOVES.push({ id: MOVES.length, letter, letterIndex: LETTER_LIST.indexOf(letter), amount, name, axis: def.axis, family: def.family, perm });
  }
}
export const MOVE_BY_NAME = new Map(MOVES.map((m) => [m.name, m.id]));
export const inverseMove = (id) => id - (id % 3) + (2 - (id % 3));

// ---------- permutation helpers ----------
export const identity = () => { const p = new Uint8Array(N_STICKERS); for (let i = 0; i < N_STICKERS; i++) p[i] = i; return p; };
/** Apply a first, then b. */
export function compose(a, b, out = new Uint8Array(N_STICKERS)) {
  for (let i = 0; i < N_STICKERS; i++) out[i] = b[a[i]];
  return out;
}
export function invert(p, out = new Uint8Array(N_STICKERS)) {
  for (let i = 0; i < N_STICKERS; i++) out[p[i]] = i;
  return out;
}
export function permOfSequence(ids) {
  let p = identity();
  for (const id of ids) p = compose(p, MOVES[id].perm);
  return p;
}

// ---------- notation ----------
export function parseAlg(str) {
  const tokens = str.replace(/[()[\],:]/g, ' ').trim().split(/\s+/).filter(Boolean);
  return tokens.map((t) => {
    const n = t.replace(/w$/, '').replace('’', "'");
    const fixed = /^[URFDLB]w/.test(t) ? t[0].toLowerCase() + t.slice(2) : n;
    const id = MOVE_BY_NAME.get(fixed);
    if (id === undefined) throw new Error(`Unknown move "${t}"`);
    return id;
  });
}
export const formatMoves = (ids) => ids.map((id) => MOVES[id].name).join(' ');
export const invertSequence = (ids) => ids.slice().reverse().map(inverseMove);

/**
 * Cancel and merge moves. Consecutive moves on the same axis commute, so
 * e.g. "R L R'" -> "L" and "U D U" -> "U2 D". Single pass with a stack.
 */
export function simplify(ids) {
  const out = [];
  for (const id of ids) {
    const m = MOVES[id];
    let merged = false;
    for (let j = out.length - 1; j >= 0; j--) {
      const o = MOVES[out[j]];
      if (o.axis !== m.axis) break;
      if (o.letter === m.letter) {
        const amount = (o.amount + m.amount) % 4;
        if (amount === 0) out.splice(j, 1);
        else out[j] = o.letterIndex * 3 + amount - 1;
        merged = true;
        break;
      }
    }
    if (!merged) out.push(id);
  }
  return out;
}
