'use strict';

const CANVAS_FONT = '"Pretendard Variable", Pretendard, -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Malgun Gothic", system-ui, sans-serif';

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

/** 영상/배경용 월페이퍼 (앱 배경과 같은 분위기) */
function drawWallpaper(ctx, W, H) {
  ctx.fillStyle = '#0b0b16';
  ctx.fillRect(0, 0, W, H);
  const blobs = [
    [0.08, 0.0, 0.55, 'rgba(94,92,230,0.55)'],
    [0.95, 0.2, 0.45, 'rgba(191,90,242,0.35)'],
    [0.5, 1.1, 0.55, 'rgba(10,132,255,0.38)'],
    [0.85, 1.0, 0.3, 'rgba(255,55,95,0.25)'],
  ];
  const m = Math.max(W, H);
  for (const [x, y, r, c] of blobs) {
    const g = ctx.createRadialGradient(x * W, y * H, 0, x * W, y * H, r * m);
    g.addColorStop(0, c);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }
}

/**
 * o = {
 *   dancers, positions: {id:[x,y]}, nextPositions?, selected?: Set,
 *   showNames, showPaths, snap, scale, bg: 'clear' | 'wallpaper'
 * }
 */
function drawStage(ctx, L, o) {
  const { ox, oy, cell, sw, sh, W, H, cols, rows } = L;
  const s = o.scale || 1;

  // 배경
  if (o.bg === 'wallpaper') drawWallpaper(ctx, W, H);
  else ctx.clearRect(0, 0, W, H);

  // 바닥 (유리 판)
  const rad = Math.min(18 * s, cell * 0.5);
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.35)';
  ctx.shadowBlur = 30 * s;
  ctx.shadowOffsetY = 10 * s;
  roundRect(ctx, ox, oy, sw, sh, rad);
  const grad = ctx.createLinearGradient(0, oy, 0, oy + sh);
  grad.addColorStop(0, 'rgba(255,255,255,0.07)');
  grad.addColorStop(1, 'rgba(255,255,255,0.11)');
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.restore();

  ctx.save();
  roundRect(ctx, ox, oy, sw, sh, rad);
  ctx.clip();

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
  ctx.strokeStyle = 'rgba(255,255,255,0.09)';
  ctx.lineWidth = Math.max(1, s);
  ctx.beginPath();
  for (let i = 1; i < cols; i++) { const x = ox + i * cell; ctx.moveTo(x, oy); ctx.lineTo(x, oy + sh); }
  for (let j = 1; j < rows; j++) { const y = oy + j * cell; ctx.moveTo(ox, y); ctx.lineTo(ox + sw, y); }
  ctx.stroke();

  // 중앙선
  ctx.strokeStyle = 'rgba(255,255,255,0.26)';
  ctx.lineWidth = 1.5 * s;
  ctx.setLineDash([6 * s, 6 * s]);
  ctx.beginPath();
  ctx.moveTo(ox + sw / 2, oy); ctx.lineTo(ox + sw / 2, oy + sh);
  ctx.moveTo(ox, oy + sh / 2); ctx.lineTo(ox + sw, oy + sh / 2);
  ctx.stroke();
  ctx.setLineDash([]);

  // 객석 쪽 빛
  const fg = ctx.createLinearGradient(0, oy + sh - 40 * s, 0, oy + sh);
  fg.addColorStop(0, 'rgba(100,210,255,0)');
  fg.addColorStop(1, 'rgba(100,210,255,0.16)');
  ctx.fillStyle = fg;
  ctx.fillRect(ox, oy + sh - 40 * s, sw, 40 * s);
  ctx.restore();

  // 테두리 + 앞쪽 라인
  ctx.strokeStyle = 'rgba(255,255,255,0.2)';
  ctx.lineWidth = 1.2 * s;
  roundRect(ctx, ox + 0.5, oy + 0.5, sw - 1, sh - 1, rad);
  ctx.stroke();
  const lg = ctx.createLinearGradient(ox, 0, ox + sw, 0);
  lg.addColorStop(0, 'rgba(100,210,255,0)');
  lg.addColorStop(0.5, 'rgba(100,210,255,0.95)');
  lg.addColorStop(1, 'rgba(100,210,255,0)');
  ctx.fillStyle = lg;
  ctx.fillRect(ox + rad, oy + sh - 1.5 * s, sw - rad * 2, 3 * s);

  // 눈금 숫자
  const fs = U.clamp(cell * 0.28, 9 * s, 14 * s);
  ctx.font = `500 ${fs}px ${CANVAS_FONT}`;
  ctx.fillStyle = 'rgba(235,235,245,0.4)';
  const stepLabel = cell < 20 ? Math.ceil(20 / cell) : 1;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  for (let i = 0; i <= cols; i++) {
    if ((i - Math.round(cols / 2)) % stepLabel !== 0 && i !== 0 && i !== cols) continue;
    ctx.fillText(U.fmtNum(i - cols / 2), ox + i * cell, oy - 7 * s);
  }
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let j = 0; j <= rows; j++) {
    if ((j - Math.round(rows / 2)) % stepLabel !== 0 && j !== 0 && j !== rows) continue;
    ctx.fillText(U.fmtNum(rows / 2 - j), ox - 9 * s, oy + j * cell);
  }

  // 객석 라벨
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const afs = U.clamp(fs, 10 * s, 13 * s);
  ctx.font = `700 ${afs}px ${CANVAS_FONT}`;
  const alabel = '객석  AUDIENCE';
  const aw = ctx.measureText(alabel).width + 22 * s;
  const ay = oy + sh + 10 * s + afs;
  ctx.fillStyle = 'rgba(100,210,255,0.14)';
  roundRect(ctx, ox + sw / 2 - aw / 2, ay - afs * 0.95, aw, afs * 1.9, afs * 0.95);
  ctx.fill();
  ctx.fillStyle = 'rgba(140,220,255,0.95)';
  ctx.fillText(alabel, ox + sw / 2, ay + 0.5);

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
      const [ax, ay2] = toPx(a), [bx, by] = toPx(b);
      ctx.strokeStyle = U.rgba(d.color, 0.6);
      ctx.lineWidth = 2 * s;
      ctx.lineCap = 'round';
      ctx.setLineDash([2 * s, 6 * s]);
      ctx.beginPath(); ctx.moveTo(ax, ay2); ctx.lineTo(bx, by); ctx.stroke();
      ctx.setLineDash([]);
      ctx.lineCap = 'butt';
      const ang = Math.atan2(by - ay2, bx - ax);
      const tipX = bx - Math.cos(ang) * (r + 2 * s), tipY = by - Math.sin(ang) * (r + 2 * s);
      const ah = Math.max(6 * s, r * 0.42);
      ctx.fillStyle = U.rgba(d.color, 0.85);
      ctx.beginPath();
      ctx.moveTo(tipX, tipY);
      ctx.lineTo(tipX - Math.cos(ang - 0.5) * ah, tipY - Math.sin(ang - 0.5) * ah);
      ctx.lineTo(tipX - Math.cos(ang + 0.5) * ah, tipY - Math.sin(ang + 0.5) * ah);
      ctx.closePath(); ctx.fill();
      // 도착 위치 고스트
      ctx.fillStyle = U.rgba(d.color, 0.12);
      ctx.strokeStyle = U.rgba(d.color, 0.55);
      ctx.lineWidth = 1.5 * s;
      ctx.setLineDash([3 * s, 3 * s]);
      ctx.beginPath(); ctx.arc(bx, by, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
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

    // 컬러 글로우 그림자
    ctx.save();
    ctx.shadowColor = U.rgba(d.color, 0.55);
    ctx.shadowBlur = r * 0.9;
    ctx.shadowOffsetY = r * 0.18;
    ctx.fillStyle = d.color;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    ctx.restore();

    // 광택
    const gl = ctx.createLinearGradient(x, y - r, x, y + r);
    gl.addColorStop(0, 'rgba(255,255,255,0.42)');
    gl.addColorStop(0.5, 'rgba(255,255,255,0.05)');
    gl.addColorStop(1, 'rgba(0,0,0,0.12)');
    ctx.fillStyle = gl;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    ctx.lineWidth = 1 * s;
    ctx.beginPath(); ctx.arc(x, y, r - 0.5 * s, 0, Math.PI * 2); ctx.stroke();

    if (isSel) {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.5 * s;
      ctx.beginPath(); ctx.arc(x, y, r + 4 * s, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.25)';
      ctx.lineWidth = 6 * s;
      ctx.beginPath(); ctx.arc(x, y, r + 8 * s, 0, Math.PI * 2); ctx.stroke();
    }

    // 번호
    ctx.fillStyle = U.textOn(d.color);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `800 ${Math.max(9, r * 0.82)}px ${CANVAS_FONT}`;
    ctx.fillText(String(i + 1), x, y + r * 0.05);

    // 이름 (작은 유리 캡슐)
    if (o.showNames && d.name) {
      const nfs = U.clamp(r * 0.56, 10 * Math.min(s, 1.5), 26 * s);
      ctx.font = `600 ${nfs}px ${CANVAS_FONT}`;
      const tw = ctx.measureText(d.name).width;
      const ph = nfs * 1.6, pw = tw + nfs * 1.1;
      const py = y + r + 6 * s;
      ctx.fillStyle = 'rgba(16,16,28,0.62)';
      roundRect(ctx, x - pw / 2, py, pw, ph, ph / 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = '#f5f5f7';
      ctx.textBaseline = 'middle';
      ctx.fillText(d.name, x, py + ph / 2 + 0.5);
    }
  }
}

/** 타임라인 썸네일용 미니 포메이션 */
function drawMiniFormation(ctx, x, y, w, h, cols, rows, dancers, positions) {
  const cell = Math.min((w - 6) / cols, (h - 6) / rows);
  const sw = cell * cols, sh = cell * rows;
  const ox = x + (w - sw) / 2, oy = y + (h - sh) / 2;
  ctx.fillStyle = 'rgba(255,255,255,0.06)';
  roundRect(ctx, ox, oy, sw, sh, 3);
  ctx.fill();
  ctx.fillStyle = 'rgba(100,210,255,0.7)';
  ctx.fillRect(ox + 2, oy + sh - 1.5, sw - 4, 1.5);
  const r = U.clamp(cell * 0.34, 1.6, 4);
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
    this.canvas.addEventListener('dblclick', e => {
      const [px, py] = this.local(e);
      const id = this.hitDancer(px, py);
      if (id) App.focusDancerName(id);
    });
    // 댄서 우클릭 → 색상 바꾸기
    this.canvas.addEventListener('contextmenu', e => {
      if (!App.project) return;
      const [px, py] = this.local(e);
      const id = this.hitDancer(px, py);
      if (!id) return;
      e.preventDefault();
      if (!this.selected.has(id)) { this.selected = new Set([id]); App.selectionChanged(); }
      App.openColorPop(id, e.clientX + 6, e.clientY + 6);
    });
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
    App.focusArea = 'stage';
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
      ctx.clearRect(0, 0, W, H);
      this.L = null;
      return;
    }
    const L = computeStageLayout(W, H, p.cols, p.rows, { padTop: H < 420 ? 58 : 66, padBottom: 48, padX: Math.max(40, W * 0.04) });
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
      bg: 'clear',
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
      ctx.font = `600 12px ${CANVAS_FONT}`;
      const tw = ctx.measureText(label).width + 14;
      let bx = x - tw / 2, by = y - r - 38;
      bx = U.clamp(bx, 4, W - tw - 4);
      if (by < 4) by = y + r + 26;
      ctx.fillStyle = 'rgba(28,28,42,0.88)';
      ctx.strokeStyle = 'rgba(255,255,255,0.18)';
      ctx.lineWidth = 1;
      roundRect(ctx, bx, by, tw, 24, 12); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(label, bx + tw / 2, by + 12.5);
    }

    if (this.marquee) {
      const m = this.marquee;
      ctx.fillStyle = 'rgba(10,132,255,0.14)';
      ctx.strokeStyle = 'rgba(10,132,255,0.9)';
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
