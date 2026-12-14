// Flat, clickable cube net:      U
//                              L F R B
//                                D
import { FACES, pieceType, stickerName } from './cube.js';

const LAYOUT = { U: [1, 0], L: [0, 1], F: [1, 1], R: [2, 1], B: [3, 1], D: [1, 2] };

export class CubeNet {
  constructor(container, { onStickerClick } = {}) {
    this.container = container;
    container.classList.add('net');
    this.els = new Array(54);
    for (const face of FACES) {
      const f = FACES.indexOf(face);
      const faceEl = document.createElement('div');
      faceEl.className = 'net-face';
      faceEl.style.gridColumn = LAYOUT[face][0] + 1;
      faceEl.style.gridRow = LAYOUT[face][1] + 1;
      for (let i = 0; i < 9; i++) {
        const idx = f * 9 + i;
        const el = document.createElement('button');
        el.type = 'button';
        el.className = 'net-sticker';
        el.dataset.sticker = idx;
        if (i === 4) {
          el.classList.add('center');
          el.disabled = true;
          el.textContent = face;
        } else {
          el.title = `${stickerName(idx)} (${pieceType(idx)})`;
          el.addEventListener('click', () => onStickerClick?.(idx));
        }
        this.els[idx] = el;
        faceEl.appendChild(el);
      }
      container.appendChild(faceEl);
    }
  }

  /** faceColors: {U: '#fff', ...}; markers: Map(sticker -> {label, cls}); pickType: 'corner'|'edge'|null */
  render(faceColors, markers, pickType) {
    for (let idx = 0; idx < 54; idx++) {
      const el = this.els[idx];
      el.style.background = faceColors[FACES[Math.floor(idx / 9)]];
      if (idx % 9 === 4) continue;
      const m = markers.get(idx);
      el.classList.toggle('marked', !!m);
      el.classList.remove('corner-mark', 'edge-mark');
      if (m) el.classList.add(m.cls);
      el.dataset.label = m ? m.label : '';
      el.classList.toggle('dim', !!pickType && pieceType(idx) !== pickType);
    }
  }
}
