import * as THREE from 'three';
import { OrbitControls } from './vendor/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from './vendor/CSS2DRenderer.js';

const COL = {
  rem: new THREE.Color('#5fd38d'),
  go: new THREE.Color('#e0b341'),
  el: new THREE.Color('#5a5d66'),
};

const VERT = `
attribute float aSize; attribute float aAlpha; attribute vec3 aColor;
uniform float uScale; uniform float uMax;
varying vec3 vColor; varying float vAlpha;
void main() {
  vColor = aColor; vAlpha = aAlpha;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = min(aSize * uScale / -mv.z, uMax * aSize);
  gl_Position = projectionMatrix * mv;
}`;
const FRAG = `
varying vec3 vColor; varying float vAlpha;
void main() {
  float d = length(gl_PointCoord - 0.5);
  if (d > 0.5) discard;
  float a = smoothstep(0.5, 0.2, d);
  gl_FragColor = vec4(vColor, a * vAlpha);
}`;

export class WordMap {
  constructor(container, words, isAnswer, coords, onPick) {
    this.c = container; this.words = words; this.isAnswer = isAnswer; this.onPick = onPick;
    this.n = words.length;
    this.pos = new Float32Array(coords);
    this.opts = { showElim: true, showGo: true, showNb: false, threshold: 500 };
    this.data = null;

    const w = container.clientWidth || 800, h = container.clientHeight || 600;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(55, w / h, 0.1, 3000);
    this.camera.position.set(0, 20, 150);
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(window.devicePixelRatio);
    this.renderer.setSize(w, h);
    container.appendChild(this.renderer.domElement);
    this.labels = new CSS2DRenderer();
    this.labels.setSize(w, h);
    Object.assign(this.labels.domElement.style, { position: 'absolute', top: '0', left: '0', pointerEvents: 'none' });
    container.appendChild(this.labels.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.autoRotateSpeed = 0.6;

    // point cloud
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.aColor = new THREE.BufferAttribute(new Float32Array(this.n * 3), 3);
    this.aSize = new THREE.BufferAttribute(new Float32Array(this.n), 1);
    this.aAlpha = new THREE.BufferAttribute(new Float32Array(this.n), 1);
    g.setAttribute('aColor', this.aColor); g.setAttribute('aSize', this.aSize); g.setAttribute('aAlpha', this.aAlpha);
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false,
      uniforms: { uScale: { value: 520 * window.devicePixelRatio }, uMax: { value: 4.0 * window.devicePixelRatio } },
    });
    this.points = new THREE.Points(g, this.mat);
    this.scene.add(this.points);

    this.labelGroup = new THREE.Group(); this.scene.add(this.labelGroup);
    this.trailGroup = new THREE.Group(); this.scene.add(this.trailGroup);
    this.searchGroup = new THREE.Group(); this.scene.add(this.searchGroup);
    this.nbGroup = new THREE.Group(); this.scene.add(this.nbGroup);

    // faint axes for orientation
    const axes = new THREE.AxesHelper(70); axes.material.transparent = true; axes.material.opacity = 0.18;
    this.scene.add(axes);

    this.raycaster = new THREE.Raycaster();
    this.mouse = new THREE.Vector2();
    this.tip = document.createElement('div');
    this.tip.className = 'tooltip hidden'; this.tip.style.position = 'absolute';
    container.appendChild(this.tip);
    this.renderer.domElement.addEventListener('pointermove', e => this._hover(e));
    this.renderer.domElement.addEventListener('pointerleave', () => this.tip.classList.add('hidden'));
    this.renderer.domElement.addEventListener('dblclick', () => { if (this.hoverIdx != null) this.locate(this.hoverIdx); });

    this.tween = null;
    this.active = false;
    this._loop = this._loop.bind(this);
    new ResizeObserver(() => this.resize()).observe(container);
  }

  setActive(on) {
    this.active = on;
    if (on) { this.resize(); requestAnimationFrame(this._loop); }
  }

  resize() {
    const w = this.c.clientWidth, h = this.c.clientHeight;
    if (!w || !h) return;
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h); this.labels.setSize(w, h);
  }

  setOptions(o) { Object.assign(this.opts, o); if (this.data) this.update(this.data); }
  setNearby(on) {
    this.opts.showNb = on;
    // CSS2DRenderer only checks each label's own .visible, not its parent group's
    this.nbGroup.children.forEach(o => { o.visible = on; });
  }
  setAutoRotate(on) { this.controls.autoRotate = on; }

  _p(i) { return new THREE.Vector3(this.pos[3 * i], this.pos[3 * i + 1], this.pos[3 * i + 2]); }

  _label(i, cls, text) {
    const d = document.createElement('div');
    d.className = 'wm-label ' + cls; d.textContent = text ?? this.words[i];
    const o = new CSS2DObject(d); o.position.copy(this._p(i));
    return o;
  }

  _clear(group) {
    for (const ch of [...group.children]) {
      group.remove(ch);
      if (ch.element) ch.element.remove();
      ch.geometry?.dispose?.(); ch.material?.dispose?.();
    }
  }

  /** data = { remaining:Int[], guessOnly:Int[], guesses:Int[], answer:Int|null } */
  update(data) {
    this.data = data;
    const rem = new Set(data.remaining), go = new Set(data.guessOnly);
    const onlyAns = !!data.answersOnly;
    this.status = i => rem.has(i) ? 'rem' : go.has(i) ? 'go' : 'el';
    const nRem = rem.size;
    const remSize = nRem > 1000 ? 2.6 : nRem > 200 ? 3.4 : nRem > 30 ? 4.5 : 6;
    const C = this.aColor.array, S = this.aSize.array, A = this.aAlpha.array;
    for (let i = 0; i < this.n; i++) {
      let col, s, a;
      if (rem.has(i)) { col = COL.rem; s = remSize; a = 1.0; }
      else if (go.has(i)) { col = COL.go; s = this.opts.showGo ? 2.0 : 0; a = 0.75; }
      else { col = COL.el; s = this.opts.showElim ? (this.isAnswer[i] ? 1.6 : 1.3) : 0; a = 0.4; }
      if (onlyAns && !this.isAnswer[i] && !rem.has(i)) s = 0;
      C[3 * i] = col.r; C[3 * i + 1] = col.g; C[3 * i + 2] = col.b; S[i] = s; A[i] = a;
    }
    this.aColor.needsUpdate = this.aSize.needsUpdate = this.aAlpha.needsUpdate = true;

    // labels: remaining answers (+ guess-only that fit) when few enough
    this._clear(this.labelGroup);
    const th = this.opts.threshold;
    let labeled = 0;
    if (nRem <= th) {
      for (const i of rem) { this.labelGroup.add(this._label(i, 'rem')); labeled++; }
      if (this.opts.showGo && nRem + go.size <= th)
        for (const i of go) { this.labelGroup.add(this._label(i, 'go')); labeled++; }
    }

    // guess trail
    this._clear(this.trailGroup);
    const pts = data.guesses.map(i => this._p(i));
    if (data.answer != null && !data.guesses.includes(data.answer)) pts.push(this._p(data.answer));
    if (pts.length > 1) {
      const lg = new THREE.BufferGeometry().setFromPoints(pts);
      this.trailGroup.add(new THREE.Line(lg, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.7 })));
    }
    data.guesses.forEach((gi, k) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(1.1, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffffff }));
      m.position.copy(this._p(gi)); this.trailGroup.add(m);
      this.trailGroup.add(this._label(gi, gi === data.answer ? 'answer' : 'guess', `${k + 1} · ${this.words[gi]}`));
    });
    if (data.answer != null && !data.guesses.includes(data.answer)) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(1.4, 16, 12), new THREE.MeshBasicMaterial({ color: 0x3e9e6a }));
      m.position.copy(this._p(data.answer)); this.trailGroup.add(m);
      this.trailGroup.add(this._label(data.answer, 'answer', `★ ${this.words[data.answer]}`));
    }

    if (this.selected != null) this.locate(this.selected, false);  // refresh neighbours for the new state

    this.info = nRem <= th
      ? `<b>${nRem.toLocaleString()}</b> possible answer${nRem === 1 ? '' : 's'} — labelled (${labeled} labels)`
      : `<b>${nRem.toLocaleString()}</b> possible answers — too many to label (&gt; ${th}), shown as a cloud`;
    return this.info;
  }

  _hover(e) {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(this.mouse, this.camera);
    const dist = this.camera.position.distanceTo(this.controls.target);
    this.raycaster.params.Points.threshold = Math.max(0.3, dist * 0.008);
    const hits = this.raycaster.intersectObject(this.points);
    const S = this.aSize.array;
    let best = null;
    for (const h of hits) {
      if (S[h.index] <= 0) continue;
      if (!best || h.distanceToRay < best.distanceToRay - 0.2 ||
          (Math.abs(h.distanceToRay - best.distanceToRay) < 0.2 && h.distance < best.distance)) best = h;
    }
    if (!best) { this.hoverIdx = null; this.tip.classList.add('hidden'); return; }
    const i = best.index; this.hoverIdx = i;
    const st = this.status ? this.status(i) : 'rem';
    const label = { rem: 'possible answer', go: 'fits clues · guess-only word', el: 'eliminated' }[st];
    this.tip.innerHTML = `<span class="w">${this.words[i]}</span> — ${label}` +
      `<br><span style="color:#6f737c">${this.isAnswer[i] ? 'on answer list' : 'guess-only word'} · double-click to focus</span>`;
    this.tip.style.left = (e.clientX - r.left + 14) + 'px';
    this.tip.style.top = (e.clientY - r.top + 10) + 'px';
    this.tip.classList.remove('hidden');
  }

  _flyTo(target, distance) {
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    this.tween = {
      t0: performance.now(), dur: 700,
      fromT: this.controls.target.clone(), toT: target.clone(),
      fromC: this.camera.position.clone(), toC: target.clone().add(dir.multiplyScalar(distance)),
    };
  }

  locate(i, fly = true) {
    this.selected = i;
    this._clear(this.searchGroup);
    const p = this._p(i);
    const ring = new THREE.Mesh(new THREE.SphereGeometry(1.3, 16, 12),
      new THREE.MeshBasicMaterial({ color: 0xff6ad5, wireframe: true, transparent: true, opacity: 0.8 }));
    ring.position.copy(p); this.searchGroup.add(ring); this.ring = ring;
    this.searchLabel = this._label(i, 'search', `⌖ ${this.words[i]}`);
    this.searchGroup.add(this.searchLabel);
    // nearest neighbours (shown only when the "Nearby words" toggle is on)
    this._clear(this.nbGroup);
    const onlyAns = !!this.data?.answersOnly;
    const d = [];
    for (let j = 0; j < this.n; j++) if (j !== i && (!onlyAns || this.isAnswer[j])) {
      const dx = this.pos[3 * j] - p.x, dy = this.pos[3 * j + 1] - p.y, dz = this.pos[3 * j + 2] - p.z;
      d.push([dx * dx + dy * dy + dz * dz, j]);
    }
    d.sort((a, b) => a[0] - b[0]);
    for (const [, j] of d.slice(0, 14)) {
      const st = this.status ? this.status(j) : 'rem';
      const lab = this._label(j, 'nb ' + st); lab.visible = this.opts.showNb;
      this.nbGroup.add(lab);
    }
    if (fly) this._flyTo(p, 28);
  }

  focusRemaining() {
    const ids = this.data?.remaining ?? [];
    if (!ids.length) return;
    const c = new THREE.Vector3();
    ids.forEach(i => c.add(this._p(i))); c.divideScalar(ids.length);
    let r = 0; ids.forEach(i => { r = Math.max(r, this._p(i).distanceTo(c)); });
    this._flyTo(c, Math.max(25, r * 2.2));
  }

  resetView() { this._flyTo(new THREE.Vector3(0, 0, 0), 150); }

  _loop(now) {
    if (!this.active) return;
    if (this.tween) {
      const t = Math.min(1, (now - this.tween.t0) / this.tween.dur), k = t * t * (3 - 2 * t);
      this.controls.target.lerpVectors(this.tween.fromT, this.tween.toT, k);
      this.camera.position.lerpVectors(this.tween.fromC, this.tween.toC, k);
      if (t >= 1) this.tween = null;
    }
    if (this.ring) this.ring.rotation.y += 0.02;
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this.labels.render(this.scene, this.camera);
    if (this.searchLabel) this.searchLabel.element.style.zIndex = '100000';  // keep selection on top
    requestAnimationFrame(this._loop);
  }
}
