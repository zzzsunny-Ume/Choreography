'use strict';

/* =========================================================
 * 무대 그리기 (에디터 미리보기 + 동영상 렌더링이 같이 사용)
 * 좌표계: x ∈ [0, cols], y ∈ [0, rows]  (y=0 이 무대 뒤, y=rows 가 객석 쪽)
 * 화면 표시 좌표는 무대 중앙을 (0, 0) 으로, 위쪽(무대 뒤)이 + 방향
 * ========================================================= */

function computeStageLayout(W, H, cols, rows, opt = {}) {
  const padX = opt.padX ?? Math.max(34, W * 0.04);
  const padTop = opt.padTop ?? Math.max(34, H * 0.06);
  const padBottom = opt.padBottom ?? Math.max(44, H * 0.08);
  const aw = Math.max(10, W - padX * 2);
  const ah = Math.max(10, H - padTop - padBottom);
  const cell = Math.max(2, Math.min(aw / cols, ah / rows));
  const sw = cell * cols, sh = cell * rows;
  const ox = (W - sw) / 2;
  const oy = padTop + (ah - sh) / 2;
  return { ox, oy, cell, sw, sh, W, H, cols, rows };
}

function dancerRadius(L) {
  return Math.max(6, Math.min(L.cell * 0.34, 64));
}

/** 표시용 좌표 (중앙 기준) */
function displayCoord(x, y, cols, rows) {
  return [x - cols / 2, rows / 2 - y];
}

/**
 * o = {
 *   dancers, positions: {id:[x,y]}, nextPositions?, selected?: Set,
 *   showNames, showPaths, snap, scale, hoverId, highlightKf
 * }
 */
function drawStage(ctx, L, o) {
  const { ox, oy, cell, sw, sh, W, H, cols, rows } = L;
  const s = o.scale || 1;

  // 배경
  ctx.fillStyle = '#101218';
  ctx.fillRect(0, 0, W, H);

  // 바닥
  const grad = ctx.createLinearGradient(0, oy, 0, oy + sh);
  grad.addColorStop(0, '#1a1d26');
  grad.addColorStop(1, '#20242f');
  ctx.fillStyle = grad;
  ctx.fillRect(ox, oy, sw, sh);

  // 보조 격자 (0.5칸)
  if (o.snap && o.snap < 1 && cell >= 26) {
    ctx.strokeStyle = 'rgba(255,255,255,0.035)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0.5; i < cols; i++) { const x = ox + i * cell; ctx.moveTo(x, oy); ctx.lineTo(x, oy + sh); }
    for (let j = 0.5; j < rows; j++) { const y = oy + j * cell; ctx.moveTo(ox, y); ctx.lineTo(ox + sw, y); }
    ctx.stroke();
  }

  // 격자
  ctx.strokeStyle = 'rgba(255,255,255,0.10)';
  ctx.lineWidth = Math.max(1, s);
  ctx.beginPath();
  for (let i = 0; i <= cols; i++) { const x = ox + i * cell; ctx.moveTo(x, oy); ctx.lineTo(x, oy + sh); }
  for (let j = 0; j <= rows; j++) { const y = oy + j * cell; ctx.moveTo(ox, y); ctx.lineTo(ox + sw, y); }
  ctx.stroke();

  // 중앙선
  ctx.strokeStyle = 'rgba(255,255,255,0.30)';
  ctx.lineWidth = 1.5 * s;
  ctx.setLineDash([6 * s, 5 * s]);
  ctx.beginPath();
  ctx.moveTo(ox + sw / 2, oy); ctx.lineTo(ox + sw / 2, oy + sh);
  ctx.moveTo(ox, oy + sh / 2); ctx.lineTo(ox + sw, oy + sh / 2);
  ctx.stroke();
  ctx.setLineDash([]);

  // 테두리
  ctx.strokeStyle = 'rgba(255,255,255,0.38)';
  ctx.lineWidth = 2 * s;
  ctx.strokeRect(ox, oy, sw, sh);

  // 앞쪽(객석) 표시
  ctx.fillStyle = 'rgba(108,140,255,0.55)';
  ctx.fillRect(ox, oy + sh - 1 * s, sw, 3 * s);

  // 눈금 숫자
  const fs = U.clamp(cell * 0.3, 9 * s, 15 * s);
  ctx.font = `${fs}px system-ui, sans-serif`;
  ctx.fillStyle = 'rgba(200,206,220,0.55)';
  const stepLabel = cell < 20 ? Math.ceil(20 / cell) : 1;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  for (let i = 0; i <= cols; i++) {
    const v = i - cols / 2;
    if (Math.round(v * 2) % stepLabel !== 0 && i !== 0 && i !== cols) continue;
    ctx.fillText(U.fmtNum(v), ox + i * cell, oy - 6 * s);
  }
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let j = 0; j <= rows; j++) {
    const v = rows / 2 - j;
    if (Math.round(v * 2) % stepLabel !== 0 && j !== 0 && j !== rows) continue;
    ctx.fillText(U.fmtNum(v), ox - 8 * s, oy + j * cell);
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillStyle = 'rgba(143,170,255,0.8)';
  ctx.font = `600 ${U.clamp(fs * 1.05, 10 * s, 16 * s)}px system-ui, sans-serif`;
  ctx.fillText('▼  객석 (AUDIENCE)  ▼', ox + sw / 2, oy + sh + 10 * s);

  const r = dancerRadius(L);
  const toPx = (p) => [ox + p[0] * cell, oy + p[1] * cell];
  const dancers = o.dancers || [];
  const pos = o.positions || {};

  // 다음 동선
  if (o.showPaths && o.nextPositions) {
    for (const d of dancers) {
      const a = pos[d.id], b = o.nextPositions[d.id];
      if (!a || !b) continue;
      if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.01) continue;
      const [ax, ay] = toPx(a), [bx, by] = toPx(b);
      ctx.strokeStyle = U.rgba(d.color, 0.55);
      ctx.lineWidth = 2 * s;
      ctx.setLineDash([5 * s, 5 * s]);
      ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
      ctx.setLineDash([]);
      // 화살촉
      const ang = Math.atan2(by - ay, bx - ax);
      const tipX = bx - Math.cos(ang) * r, tipY = by - Math.sin(ang) * r;
      const ah = Math.max(6 * s, r * 0.45);
      ctx.fillStyle = U.rgba(d.color, 0.7);
      ctx.beginPath();
      ctx.moveTo(tipX, tipY);
      ctx.lineTo(tipX - Math.cos(ang - 0.45) * ah, tipY - Math.sin(ang - 0.45) * ah);
      ctx.lineTo(tipX - Math.cos(ang + 0.45) * ah, tipY - Math.sin(ang + 0.45) * ah);
      ctx.closePath(); ctx.fill();
      // 도착 위치 고스트
      ctx.strokeStyle = U.rgba(d.color, 0.5);
      ctx.lineWidth = 1.5 * s;
      ctx.setLineDash([3 * s, 3 * s]);
      ctx.beginPath(); ctx.arc(bx, by, r, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  // 댄서
  const sel = o.selected || new Set();
  const order = dancers.map((d, i) => [d, i]).sort((a, b) => (sel.has(a[0].id) ? 1 : 0) - (sel.has(b[0].id) ? 1 : 0));
  for (const [d, i] of order) {
    const p = pos[d.id];
    if (!p) continue;
    const [x, y] = toPx(p);
    const isSel = sel.has(d.id);

    // 그림자
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.beginPath(); ctx.ellipse(x, y + r * 0.18, r * 1.02, r * 0.95, 0, 0, Math.PI * 2); ctx.fill();

    if (isSel) {
      ctx.fillStyle = 'rgba(255,255,255,0.18)';
      ctx.beginPath(); ctx.arc(x, y, r + 7 * s, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = d.color;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    ctx.lineWidth = (isSel ? 3 : 2) * s;
    ctx.strokeStyle = isSel ? '#ffffff' : 'rgba(0,0,0,0.35)';
    ctx.stroke();

    // 번호
    ctx.fillStyle = U.textOn(d.color);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `700 ${Math.max(9, r * 0.85)}px system-ui, sans-serif`;
    ctx.fillText(String(i + 1), x, y + r * 0.04);

    // 이름
    if (o.showNames && d.name) {
      const nfs = U.clamp(r * 0.62, 10 * Math.min(s, 1.5), 30 * s);
      ctx.font = `600 ${nfs}px system-ui, sans-serif`;
      ctx.textBaseline = 'top';
      ctx.lineWidth = 3.5 * Math.max(1, s * 0.8);
      ctx.strokeStyle = 'rgba(10,12,16,0.85)';
      ctx.lineJoin = 'round';
      ctx.strokeText(d.name, x, y + r + 4 * s);
      ctx.fillStyle = '#eef1f6';
      ctx.fillText(d.name, x, y + r + 4 * s);
    }
  }
}

/** 타임라인 썸네일용 미니 포메이션 */
function drawMiniFormation(ctx, x, y, w, h, cols, rows, dancers, positions) {
  ctx.fillStyle = '#12151c';
  ctx.fillRect(x, y, w, h);
  const cell = Math.min(w / cols, h / rows);
  const sw = cell * cols, sh = cell * rows;
  const ox = x + (w - sw) / 2, oy = y + (h - sh) / 2;
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.lineWidth = 1;
  ctx.strokeRect(ox + 0.5, oy + 0.5, sw - 1, sh - 1);
  ctx.beginPath();
  ctx.moveTo(ox + sw / 2, oy); ctx.lineTo(ox + sw / 2, oy + sh);
  ctx.stroke();
  ctx.fillStyle = 'rgba(108,140,255,0.6)';
  ctx.fillRect(ox, oy + sh - 1.5, sw, 1.5);
  const r = U.clamp(cell * 0.32, 1.6, 4);
  for (const d of dancers) {
    const p = positions[d.id];
    if (!p) continue;
    ctx.fillStyle = d.color;
    ctx.beginPath(); ctx.arc(ox + p[0] * cell, oy + p[1] * cell, r, 0, Math.PI * 2); ctx.fill();
  }
}

/* =========================================================
 * 에디터의 무대 미리보기 (상호작용)
 * ========================================================= */
const Stage = {
  canvas: null, ctx: null, dpr: 1, L: null,
  selected: new Set(),
  drag: null, marquee: null, hoverId: null,

  init() {
    this.canvas = document.getElementById('stage');
    this.ctx = this.canvas.getContext('2d');
    new ResizeObserver(() => this.resize()).observe(this.canvas.parentElement);
    this.canvas.addEventListener('pointerdown', e => this.onDown(e));
    this.canvas.addEventListener('pointermove', e => this.onMove(e));
    this.canvas.addEventListener('pointerup', e => this.onUp(e));
    this.canvas.addEventListener('pointercancel', e => this.onUp(e));
    this.canvas.addEventListener('pointerleave', () => { if (!this.drag) { this.hoverId = null; App.requestRender(); } });
    this.resize();
  },

  resize() {
    const el = this.canvas;
    this.dpr = window.devicePixelRatio || 1;
    el.width = Math.max(1, Math.round(el.clientWidth * this.dpr));
    el.height = Math.max(1, Math.round(el.clientHeight * this.dpr));
    App.requestRender();
  },

  local(e) {
    const r = this.canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  },
  toGrid(px, py) { return [(px - this.L.ox) / this.L.cell, (py - this.L.oy) / this.L.cell]; },
  toPx(g) { return [this.L.ox + g[0] * this.L.cell, this.L.oy + g[1] * this.L.cell]; },

  hitDancer(px, py) {
    if (!this.L || !App.project) return null;
    const pos = App.currentPositions();
    const r = dancerRadius(this.L) + 3;
    const ds = App.project.dancers;
    // 선택된 것이 위에 그려지므로 먼저 검사
    const ordered = [...ds.filter(d => this.selected.has(d.id)), ...ds.filter(d => !this.selected.has(d.id))];
    let best = null, bestD = Infinity;
    for (const d of ordered) {
      const p = pos[d.id];
      if (!p) continue;
      const [x, y] = this.toPx(p);
      const dist = Math.hypot(px - x, py - y);
      if (dist <= r && dist < bestD - 0.5) { best = d.id; bestD = dist; }
    }
    return best;
  },

  onDown(e) {
    if (!App.project || e.button !== 0) return;
    this.canvas.setPointerCapture(e.pointerId);
    const [px, py] = this.local(e);
    const id = this.hitDancer(px, py);
    const additive = e.shiftKey || e.metaKey || e.ctrlKey;
    if (id) {
      if (additive) {
        if (this.selected.has(id)) { this.selected.delete(id); App.selectionChanged(); return; }
        this.selected.add(id);
      } else if (!this.selected.has(id)) {
        this.selected = new Set([id]);
      }
      if (Player.playing) Player.pause();
      const pos = App.currentPositions();
      const start = {};
      for (const sid of this.selected) if (pos[sid]) start[sid] = pos[sid].slice();
      this.drag = { anchor: id, start, g0: this.toGrid(px, py), p0: [px, py], moved: false, kf: null };
      this.canvas.style.cursor = 'grabbing';
    } else {
      if (!additive) this.selected.clear();
      this.marquee = { x0: px, y0: py, x1: px, y1: py, base: new Set(this.selected) };
    }
    App.selectionChanged();
  },

  onMove(e) {
    if (!App.project || !this.L) return;
    const [px, py] = this.local(e);
    if (this.drag) {
      const d = this.drag;
      if (!d.moved && Math.hypot(px - d.p0[0], py - d.p0[1]) < 3) return;
      const p = App.project;
      if (!d.moved) {
        App.checkpoint();
        d.kf = App.ensureKeyframeAt(Player.t);
        App.selectKeyframe(d.kf.id, false);
        d.moved = true;
      }
      const g = this.toGrid(px, py);
      const step = e.altKey ? 0 : p.snap;
      const a0 = d.start[d.anchor];
      const ax = U.snap(a0[0] + g[0] - d.g0[0], step);
      const ay = U.snap(a0[1] + g[1] - d.g0[1], step);
      let dx = ax - a0[0], dy = ay - a0[1];
      // 무리 전체가 무대 밖으로 나가지 않도록 이동량 제한
      for (const id in d.start) {
        const s0 = d.start[id];
        dx = U.clamp(dx, -s0[0], p.cols - s0[0]);
        dy = U.clamp(dy, -s0[1], p.rows - s0[1]);
      }
      for (const id in d.start) {
        const s0 = d.start[id];
        d.kf.pos[id] = [round4(s0[0] + dx), round4(s0[1] + dy)];
      }
      App.changed(false);
      return;
    }
    if (this.marquee) {
      const m = this.marquee;
      m.x1 = px; m.y1 = py;
      const x0 = Math.min(m.x0, m.x1), x1 = Math.max(m.x0, m.x1);
      const y0 = Math.min(m.y0, m.y1), y1 = Math.max(m.y0, m.y1);
      const pos = App.currentPositions();
      const sel = new Set(m.base);
      for (const d of App.project.dancers) {
        const q = pos[d.id];
        if (!q) continue;
        const [x, y] = this.toPx(q);
        if (x >= x0 && x <= x1 && y >= y0 && y <= y1) sel.add(d.id);
      }
      this.selected = sel;
      App.selectionChanged();
      return;
    }
    const id = this.hitDancer(px, py);
    if (id !== this.hoverId) {
      this.hoverId = id;
      this.canvas.style.cursor = id ? 'grab' : 'default';
      App.requestRender();
    }
  },

  onUp(e) {
    if (this.drag) {
      if (this.drag.moved) App.changed(true);
      this.drag = null;
      this.canvas.style.cursor = this.hoverId ? 'grab' : 'default';
    }
    if (this.marquee) {
      this.marquee = null;
      App.requestRender();
    }
  },

  render() {
    const W = this.canvas.clientWidth, H = this.canvas.clientHeight;
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const p = App.project;
    if (!p) {
      ctx.fillStyle = '#101218';
      ctx.fillRect(0, 0, W, H);
      this.L = null;
      return;
    }
    const L = computeStageLayout(W, H, p.cols, p.rows);
    this.L = L;
    const positions = App.currentPositions();
    drawStage(ctx, L, {
      dancers: p.dancers,
      positions,
      nextPositions: p.showPaths ? App.nextKeyframePositions(Player.t) : null,
      selected: this.selected,
      showNames: p.showNames,
      showPaths: p.showPaths,
      snap: p.snap,
      scale: 1,
    });

    // 마우스 오버 / 드래그 중인 댄서 좌표
    const tipId = this.drag?.moved ? this.drag.anchor : this.hoverId;
    if (tipId && positions[tipId]) {
      const d = p.dancers.find(x => x.id === tipId);
      const [gx, gy] = positions[tipId];
      const [cx, cy] = displayCoord(gx, gy, p.cols, p.rows);
      const label = `${d ? d.name + '  ' : ''}(${U.fmtNum(cx)}, ${U.fmtNum(cy)})`;
      const [x, y] = this.toPx(positions[tipId]);
      const r = dancerRadius(L);
      ctx.font = '600 12px system-ui, sans-serif';
      const tw = ctx.measureText(label).width + 14;
      let bx = x - tw / 2, by = y - r - 34;
      bx = U.clamp(bx, 4, W - tw - 4);
      if (by < 4) by = y + r + 26;
      ctx.fillStyle = 'rgba(15,17,23,0.92)';
      ctx.strokeStyle = 'rgba(255,255,255,0.18)';
      ctx.lineWidth = 1;
      roundRect(ctx, bx, by, tw, 22, 6); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(label, bx + tw / 2, by + 11);
    }

    if (this.marquee) {
      const m = this.marquee;
      ctx.fillStyle = 'rgba(108,140,255,0.12)';
      ctx.strokeStyle = 'rgba(108,140,255,0.8)';
      ctx.lineWidth = 1;
      const x = Math.min(m.x0, m.x1), y = Math.min(m.y0, m.y1);
      const w = Math.abs(m.x1 - m.x0), h = Math.abs(m.y1 - m.y0);
      ctx.fillRect(x, y, w, h); ctx.strokeRect(x + 0.5, y + 0.5, w, h);
    }
  },
};

function round4(v) { return Math.round(v * 10000) / 10000; }

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
