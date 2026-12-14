// CSS-3D Rubik's cube with animated layer turns. No dependencies.
// Model coords: x right, y up, z front. CSS coords: x right, y DOWN, z towards viewer.
import { STICKERS, stickerAt, MOVES, LETTERS } from './cube.js';

const SIZE = 56; // px per cubie
const toCss = ([x, y, z]) => [x, -y, z];

function cssMatrix(R, t = [0, 0, 0]) {
  // R: 3x3 rows in CSS coords. matrix3d is column-major.
  return `matrix3d(${R[0][0]},${R[1][0]},${R[2][0]},0,${R[0][1]},${R[1][1]},${R[2][1]},0,${R[0][2]},${R[1][2]},${R[2][2]},0,${t[0]},${t[1]},${t[2]},1)`;
}

function modelRotation(axis, theta) {
  const c = Math.cos(theta), s = Math.sin(theta);
  if (axis === 'x') return [[1, 0, 0], [0, c, -s], [0, s, c]];
  if (axis === 'y') return [[c, 0, s], [0, 1, 0], [-s, 0, c]];
  return [[c, -s, 0], [s, c, 0], [0, 0, 1]];
}
const D = [1, -1, 1];
const toCssRotation = (M) => M.map((row, i) => row.map((v, j) => v * D[i] * D[j]));

// orthonormal (u, v, n) basis with u = v × n so the face isn't mirrored
function faceBasis(nModel) {
  const n = toCss(nModel);
  let v;
  if (n[1] === -1) v = [0, 0, 1];        // top
  else if (n[1] === 1) v = [0, 0, -1];   // bottom
  else v = [0, 1, 0];                    // sides
  const u = [v[1] * n[2] - v[2] * n[1], v[2] * n[0] - v[0] * n[2], v[0] * n[1] - v[1] * n[0]];
  return [[u[0], v[0], n[0]], [u[1], v[1], n[1]], [u[2], v[2], n[2]]];
}

const NORMALS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];

export class Cube3D {
  constructor(container, { onStickerClick } = {}) {
    this.container = container;
    this.onStickerClick = onStickerClick;
    this.pitch = -28; this.yaw = -38;
    this.state = Uint8Array.from({ length: 54 }, (_, i) => i);
    this.faceColors = {};
    this.markers = new Map();
    this.highlight = new Set();
    this.animating = false;

    container.classList.add('cube3d');
    this.scene = document.createElement('div');
    this.scene.className = 'cube3d-scene';
    this.root = document.createElement('div');
    this.root.className = 'cube3d-root';
    this.scene.appendChild(this.root);
    container.appendChild(this.scene);

    this.cubies = [];
    this.stickerEls = new Array(54);
    for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) {
      if (!x && !y && !z) continue;
      const pos = [x, y, z];
      const el = document.createElement('div');
      el.className = 'cubie';
      for (const n of NORMALS) {
        const face = document.createElement('div');
        face.className = 'cubie-face';
        face.style.transform = cssMatrix(faceBasis(n), toCss(n).map((v) => (v * SIZE) / 2));
        const outer = n.every((v, i) => v === 0 || v === pos[i]);
        if (outer) {
          const st = document.createElement('div');
          st.className = 'sticker3d';
          const idx = stickerAt(pos, n);
          st.dataset.sticker = idx;
          this.stickerEls[idx] = st;
          face.appendChild(st);
        }
        el.appendChild(face);
      }
      this.cubies.push({ el, pos });
      this.root.appendChild(el);
    }
    this.resetCubieTransforms();
    this.applyView();
    this.bindPointer();
  }

  bindPointer() {
    let drag = null;
    this.scene.addEventListener('pointerdown', (e) => {
      drag = { x: e.clientX, y: e.clientY, pitch: this.pitch, yaw: this.yaw, moved: false, target: e.target };
      this.scene.setPointerCapture(e.pointerId);
    });
    this.scene.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
      this.yaw = drag.yaw + dx * 0.5;
      this.pitch = Math.max(-89, Math.min(89, drag.pitch - dy * 0.5));
      this.applyView();
    });
    this.scene.addEventListener('pointerup', () => {
      if (drag && !drag.moved) {
        const st = drag.target.closest?.('[data-sticker]');
        if (st && this.onStickerClick) this.onStickerClick(Number(st.dataset.sticker));
      }
      drag = null;
    });
  }

  setView(pitch, yaw) { this.pitch = pitch; this.yaw = yaw; this.applyView(); }
  applyView() { this.root.style.transform = `rotateX(${this.pitch}deg) rotateY(${this.yaw}deg)`; }

  resetCubieTransforms() {
    for (const c of this.cubies) c.el.style.transform = `translate3d(${toCss(c.pos).map((v) => v * SIZE + 'px').join(',')})`;
  }

  setColors(faceColors) { this.faceColors = faceColors; this.render(); }
  setState(state) { this.state = Uint8Array.from(state); this.render(); }
  setMarkers(markers) { this.markers = markers; this.render(); }

  render() {
    for (let pos = 0; pos < 54; pos++) {
      const el = this.stickerEls[pos];
      if (!el) continue;
      el.style.background = this.faceColors[STICKERS[this.state[pos]].face] || '#888';
      const m = this.markers.get(pos);
      el.textContent = m ? m.label : '';
      el.className = 'sticker3d' + (m ? ' marked ' + m.cls : '');
    }
  }

  applyMoveInstant(id) {
    const perm = MOVES[id].perm;
    const next = new Uint8Array(54);
    for (let i = 0; i < 54; i++) next[perm[i]] = this.state[i];
    this.state = next;
  }

  /** Animate a move; resolves when done. */
  animateMove(id, duration = 250) {
    const m = MOVES[id];
    const def = LETTERS[m.letter];
    const axisIdx = { x: 0, y: 1, z: 2 }[def.axis];
    const q = def.sign * (m.amount === 3 ? -1 : m.amount);
    const target = (q * Math.PI) / 2;
    const layer = this.cubies.filter((c) => def.layers.includes(c.pos[axisIdx]));
    this.animating = true;
    return new Promise((resolve) => {
      const start = performance.now();
      const dur = duration * (Math.abs(q) === 2 ? 1.4 : 1);
      const frame = (now) => {
        const t = Math.min(1, (now - start) / dur);
        const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
        const R = toCssRotation(modelRotation(def.axis, target * e));
        for (const c of layer) {
          c.el.style.transform = `${cssMatrix(R)} translate3d(${toCss(c.pos).map((v) => v * SIZE + 'px').join(',')})`;
        }
        if (t < 1) requestAnimationFrame(frame);
        else {
          this.applyMoveInstant(id);
          this.resetCubieTransforms();
          this.render();
          this.animating = false;
          resolve();
        }
      };
      requestAnimationFrame(frame);
    });
  }
}
