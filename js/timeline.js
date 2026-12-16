'use strict';

/* =========================================================
 * 타임라인: 눈금자 / 포메이션(키프레임) 트랙 / 음악 파형 트랙 / 스크롤바
 * 휠 = 확대·축소, Shift+휠(또는 가로 스크롤) = 좌우 이동
 * ========================================================= */
const TL = { RULER: 26, FORM: 78, AUDIO: 92, SCROLL: 14, PAD: 14 };
TL.FORM_Y = TL.RULER;
TL.AUDIO_Y = TL.RULER + TL.FORM;
TL.SCROLL_Y = TL.RULER + TL.FORM + TL.AUDIO;

const Timeline = {
  canvas: null, ctx: null, dpr: 1,
  pps: 40,          // pixels per second
  viewStart: 0,     // 화면 왼쪽 끝의 시간(초)
  drag: null,
  hoverKfId: null,
  peaks: null,      // 파형 요약 데이터

  init() {
    this.canvas = document.getElementById('timeline');
    this.ctx = this.canvas.getContext('2d');
    new ResizeObserver(() => this.resize()).observe(this.canvas.parentElement);
    this.canvas.addEventListener('wheel', e => this.onWheel(e), { passive: false });
    this.canvas.addEventListener('pointerdown', e => this.onDown(e));
    this.canvas.addEventListener('pointermove', e => this.onMove(e));
    this.canvas.addEventListener('pointerup', e => this.onUp(e));
    this.canvas.addEventListener('pointercancel', e => this.onUp(e));
    this.canvas.addEventListener('dblclick', e => this.onDbl(e));
    this.resize();
  },

  get W() { return this.canvas.clientWidth; },
  get H() { return this.canvas.clientHeight; },
  visibleDur() { return Math.max(1, this.W - TL.PAD * 2) / this.pps; },

  resize() {
    this.dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.max(1, Math.round(this.W * this.dpr));
    this.canvas.height = Math.max(1, Math.round(this.H * this.dpr));
    this.clampView();
    App.requestRender();
  },

  t2x(t) { return (t - this.viewStart) * this.pps + TL.PAD; },
  x2t(x) { return this.viewStart + (x - TL.PAD) / this.pps; },

  minPps() { return Math.max(0.5, (this.W - TL.PAD * 2) / Math.max(1, App.duration())); },
  maxPps() { return 3000; },

  clampView() {
    this.pps = U.clamp(this.pps, this.minPps(), this.maxPps());
    const maxStart = Math.max(0, App.duration() - this.visibleDur());
    this.viewStart = U.clamp(this.viewStart, 0, maxStart);
  },

  fit() {
    this.pps = this.minPps();
    this.viewStart = 0;
    this.clampView();
    App.requestRender();
  },

  zoomAt(x, factor) {
    const t = this.x2t(x);
    this.pps = U.clamp(this.pps * factor, this.minPps(), this.maxPps());
    this.viewStart = t - (x - TL.PAD) / this.pps;
    this.clampView();
    App.requestRender();
  },

  zoomCenter(factor) {
    const px = this.t2x(Player.t);
    const x = (px >= 0 && px <= this.W) ? px : this.W / 2;
    this.zoomAt(x, factor);
  },

  /** 시간이 화면 밖이면 보이도록 스크롤 (키프레임 점프 등) */
  ensureVisible(t) {
    const vd = this.visibleDur();
    if (t < this.viewStart || t > this.viewStart + vd) {
      this.viewStart = t - vd * 0.3;
      this.clampView();
    }
  },

  /** 재생 중 재생헤드가 화면 밖으로 나가면 따라가기 */
  follow(t) {
    const vd = this.visibleDur();
    if (t > this.viewStart + vd * 0.92 || t < this.viewStart) {
      this.viewStart = t - vd * 0.08;
      this.clampView();
    }
  },

  /* ---------- 파형 ---------- */
  setAudio(buffer) {
    if (!buffer) { this.peaks = null; return; }
    const ch0 = buffer.getChannelData(0);
    const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null;
    const len = buffer.length;
    // 모노 다운믹스 (raw 확대용)
    let mono = ch0;
    if (ch1) {
      mono = new Float32Array(len);
      for (let i = 0; i < len; i++) mono[i] = (ch0[i] + ch1[i]) * 0.5;
    }
    const base = 64;
    const n = Math.ceil(len / base);
    const mn = new Float32Array(n), mx = new Float32Array(n);
    for (let b = 0; b < n; b++) {
      let lo = 1, hi = -1;
      const end = Math.min(len, (b + 1) * base);
      for (let i = b * base; i < end; i++) {
        const v = mono[i];
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      mn[b] = lo; mx[b] = hi;
    }
    const levels = [{ size: base, min: mn, max: mx }];
    while (levels[levels.length - 1].min.length > 2000) {
      const prev = levels[levels.length - 1];
      const m = Math.ceil(prev.min.length / 4);
      const a = new Float32Array(m), z = new Float32Array(m);
      for (let i = 0; i < m; i++) {
        let lo = 1, hi = -1;
        for (let k = i * 4; k < Math.min(prev.min.length, i * 4 + 4); k++) {
          if (prev.min[k] < lo) lo = prev.min[k];
          if (prev.max[k] > hi) hi = prev.max[k];
        }
        a[i] = lo; z[i] = hi;
      }
      levels.push({ size: prev.size * 4, min: a, max: z });
    }
    // 정규화 (작은 음량의 곡도 보기 좋게)
    let peak = 0;
    const top = levels[levels.length - 1];
    for (let i = 0; i < top.min.length; i++) peak = Math.max(peak, -top.min[i], top.max[i]);
    this.peaks = { levels, mono, sr: buffer.sampleRate, len, norm: peak > 0 ? 1 / peak : 1 };
  },

  /* ---------- 입력 ---------- */
  local(e) {
    const r = this.canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  },

  onWheel(e) {
    if (!App.project) return;
    e.preventDefault();
    const [x] = this.local(e);
    const horizontal = e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY);
    if (horizontal) {
      const d = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX;
      this.viewStart += d / this.pps;
      this.clampView();
    } else {
      let dy = e.deltaY;
      if (e.deltaMode === 1) dy *= 30;
      const factor = Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0016));
      this.zoomAt(x, factor);
    }
    App.requestRender();
  },

  thumbRect() {
    const dur = Math.max(0.001, App.duration());
    const W = this.W;
    const w = Math.max(24, Math.min(W, (this.visibleDur() / dur) * W));
    const x = dur > this.visibleDur() ? (this.viewStart / (dur - this.visibleDur())) * (W - w) : 0;
    return { x, w };
  },

  layoutKeyframes() {
    // 각 키프레임의 x, 썸네일 표시 여부 계산
    const p = App.project;
    const kfs = p.keyframes;
    const th = 44;
    const tw = U.clamp(th * p.cols / p.rows, 28, 96);
    return kfs.map((k, i) => {
      const x = this.t2x(k.t);
      const nx = i + 1 < kfs.length ? this.t2x(kfs[i + 1].t) : Infinity;
      const showThumb = nx - x >= tw + 12;
      return { k, i, x, showThumb, thumb: { x: x + 5, y: TL.FORM_Y + 6, w: tw, h: th } };
    });
  },

  hitKf(x, y) {
    if (y < TL.FORM_Y || y >= TL.AUDIO_Y) return null;
    let best = null, bestD = 8;
    for (const it of this.layoutKeyframes()) {
      const d = Math.abs(x - it.x);
      if (d < bestD) { best = it.k; bestD = d; }
    }
    if (best) return best;
    for (const it of this.layoutKeyframes()) {
      if (!it.showThumb) continue;
      const r = it.thumb;
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return it.k;
    }
    return null;
  },

  /** 빨간 재생헤드 위인지 (키프레임 ◆ 줄은 제외 — 그곳은 키프레임 잡기용) */
  onPlayhead(x, y) {
    if (y >= TL.SCROLL_Y) return false;
    const diamondY = TL.FORM_Y + 63;
    if (y >= TL.FORM_Y && Math.abs(y - diamondY) <= 9) return false;
    return Math.abs(x - this.t2x(Player.t)) <= 7;
  },

  onDown(e) {
    if (!App.project || e.button !== 0) return;
    this.canvas.setPointerCapture(e.pointerId);
    const [x, y] = this.local(e);
    App.focusArea = 'timeline';

    if (y >= TL.SCROLL_Y) {
      const th = this.thumbRect();
      if (x < th.x || x > th.x + th.w) {
        // 해당 위치로 점프
        const dur = App.duration();
        const frac = U.clamp((x - th.w / 2) / Math.max(1, this.W - th.w), 0, 1);
        this.viewStart = frac * Math.max(0, dur - this.visibleDur());
        this.clampView();
      }
      this.drag = { type: 'scroll', x0: x, vs0: this.viewStart };
      App.requestRender();
      return;
    }

    // 재생헤드를 잡으면 키프레임보다 우선해서 재생헤드를 끌기
    if (this.onPlayhead(x, y)) {
      this.drag = { type: 'scrub', off: x - this.t2x(Player.t) };
      this.canvas.style.cursor = 'ew-resize';
      return;
    }

    if (y >= TL.FORM_Y && y < TL.AUDIO_Y) {
      const kf = this.hitKf(x, y);
      if (kf) {
        App.selectKeyframe(kf.id);
        Player.seek(kf.t);
        this.drag = { type: 'kf', kf, x0: x, t0: kf.t, moved: false };
        return;
      }
      App.selectKeyframe(null);
    }

    this.drag = { type: 'scrub', off: 0 };
    Player.seek(App.snapTime(this.x2t(x), !App.project.beatSnap || e.altKey));
  },

  onMove(e) {
    if (!App.project) return;
    const [x, y] = this.local(e);
    const d = this.drag;
    if (!d) {
      let cursor = 'default';
      if (y >= TL.SCROLL_Y) cursor = 'pointer';
      else if (this.onPlayhead(x, y)) {
        if (this.hoverKfId) { this.hoverKfId = null; App.requestRender(); }
        cursor = 'ew-resize';
      } else {
        const kf = this.hitKf(x, y);
        const id = kf ? kf.id : null;
        if (id !== this.hoverKfId) { this.hoverKfId = id; App.requestRender(); }
        cursor = kf ? 'ew-resize' : 'default';
      }
      this.canvas.style.cursor = cursor;
      return;
    }
    if (d.type === 'scroll') {
      const th = this.thumbRect();
      const range = Math.max(1, this.W - th.w);
      const dur = App.duration();
      this.viewStart = d.vs0 + ((x - d.x0) / range) * Math.max(0, dur - this.visibleDur());
      this.clampView();
      App.requestRender();
    } else if (d.type === 'scrub') {
      if (x > this.W - 4) { this.viewStart += 8 / this.pps; this.clampView(); }
      if (x < 4) { this.viewStart -= 8 / this.pps; this.clampView(); }
      Player.seek(App.snapTime(this.x2t(U.clamp(x - (d.off || 0), 0, this.W)), !App.project.beatSnap || e.altKey));
    } else if (d.type === 'kf') {
      if (!d.moved && Math.abs(x - d.x0) < 3) return;
      if (!d.moved) { App.checkpoint(); d.moved = true; }
      let t = d.t0 + (x - d.x0) / this.pps;
      t = U.clamp(App.snapTime(t, e.altKey), 0, App.duration());
      // 다른 키프레임과 정확히 겹치지 않게
      const other = App.project.keyframes.find(k => k !== d.kf && Math.abs(k.t - t) < 1 / 60);
      if (!other) d.kf.t = Math.round(t * 1000) / 1000;
      App.sortKeyframes();
      Player.seek(d.kf.t);
      App.changed(false);
    }
  },

  onUp() {
    if (this.drag && this.drag.type === 'kf' && this.drag.moved) App.changed(true);
    this.drag = null;
  },

  onDbl(e) {
    if (!App.project) return;
    const [x, y] = this.local(e);
    if (y >= TL.FORM_Y && y < TL.AUDIO_Y && !this.hitKf(x, y)) {
      const t = App.snapTime(this.x2t(x), e.altKey);
      Player.seek(t);
      App.addKeyframe();
    }
  },

  /* ---------- 그리기 ---------- */
  render() {
    const ctx = this.ctx, W = this.W, H = this.H;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const p = App.project;
    if (!p) return;
    this.clampView();
    const dur = App.duration();
    const endX = this.t2x(dur);

    // 트랙 레인 (둥근 유리 띠)
    const x0 = Math.max(4, this.t2x(0) - 6), x1 = Math.min(W - 4, endX + 6);
    ctx.fillStyle = 'rgba(255,255,255,0.045)';
    roundRect(ctx, x0, TL.FORM_Y + 3, x1 - x0, TL.FORM - 6, 12); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.03)';
    roundRect(ctx, x0, TL.AUDIO_Y + 3, x1 - x0, TL.AUDIO - 6, 12); ctx.fill();

    this.drawRuler(ctx, W);
    this.drawBeatGrid(ctx, W);
    this.drawWave(ctx, W);
    this.drawFormationTrack(ctx, W);


    this.drawScrollbar(ctx, W);

    // 재생헤드
    const px = Math.round(this.t2x(Player.t)) + 0.5;
    if (px >= -10 && px <= W + 10) {
      ctx.save();
      ctx.shadowColor = 'rgba(255,55,95,0.6)';
      ctx.shadowBlur = 8;
      ctx.strokeStyle = '#ff375f';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(px, 4); ctx.lineTo(px, TL.SCROLL_Y - 2); ctx.stroke();
      ctx.fillStyle = '#ff375f';
      roundRect(ctx, px - 6, 2, 12, 20, 6); ctx.fill();
      ctx.restore();
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.fillRect(px - 0.75, 7, 1.5, 10);
    }
  },

  drawRuler(ctx, W) {
    const steps = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
    let major = steps[steps.length - 1];
    for (const s of steps) { if (s * this.pps >= 70) { major = s; break; } }
    const minor = major / (major === 15 || major === 30 || major === 60 ? 3 : 5) ;
    const t0 = Math.floor(this.viewStart / minor) * minor;
    const t1 = this.viewStart + this.visibleDur();
    const dur = App.duration();
    ctx.strokeStyle = 'rgba(235,235,245,0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let t = t0; t <= t1 + minor; t += minor) {
      if (t < -1e-9 || t > dur + 1e-9) continue;
      const x = Math.round(this.t2x(t)) + 0.5;
      const isMajor = Math.abs(t / major - Math.round(t / major)) < 1e-6;
      ctx.moveTo(x, isMajor ? TL.RULER - 10 : TL.RULER - 5);
      ctx.lineTo(x, TL.RULER - 1);
    }
    ctx.stroke();
    ctx.fillStyle = 'rgba(235,235,245,0.5)';
    ctx.font = `500 10.5px "SF Mono", ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    const prec = major < 0.1 ? 2 : major < 1 ? 1 : 0;
    const tStart = Math.floor(this.viewStart / major) * major;
    for (let t = tStart; t <= t1 + major; t += major) {
      if (t < -1e-9 || t > dur + 1e-9) continue;
      const x = this.t2x(t);
      ctx.fillText(U.fmtTime(t, prec), x + 4, 4);
    }
  },

  drawBeatGrid(ctx, W) {
    const p = App.project;
    if (!(p.bpm > 0)) return;
    const beat = 60 / p.bpm;
    if (beat * this.pps < 5) return;
    const off = p.beatOffset || 0;
    const t1 = this.viewStart + this.visibleDur();
    let n = Math.floor((this.viewStart - off) / beat);
    const dur = App.duration();
    for (; ; n++) {
      const t = off + n * beat;
      if (t > t1 || t > dur) break;
      if (t < 0) continue;
      const x = Math.round(this.t2x(t)) + 0.5;
      const bar = ((n % 4) + 4) % 4 === 0;
      ctx.strokeStyle = bar ? 'rgba(255,214,10,0.25)' : 'rgba(255,255,255,0.06)';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x, TL.FORM_Y); ctx.lineTo(x, TL.SCROLL_Y); ctx.stroke();
      if (bar && beat * 4 * this.pps > 26) {
        ctx.fillStyle = 'rgba(255,214,10,0.7)';
        ctx.font = `700 10px ${CANVAS_FONT}`;
        ctx.textAlign = 'left'; ctx.textBaseline = 'top';
        ctx.fillText(String(Math.floor(n / 4) + 1), x + 3, TL.AUDIO_Y + 6);
      }
    }
  },

  drawWave(ctx, W) {
    const top = TL.AUDIO_Y, h = TL.AUDIO;
    const mid = top + h / 2;
    if (!this.peaks) {
      ctx.fillStyle = 'rgba(235,235,245,0.38)';
      ctx.font = `500 12px ${CANVAS_FONT}`;
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText(App.audioBuffer ? '' : '노래 없음 — 상단의 "♪ 노래 선택"으로 음악을 추가하세요', 22, mid);
      return;
    }
    const { levels, mono, sr, len, norm } = this.peaks;
    const spp = sr / this.pps; // samples per pixel
    let lvl = null;
    for (const L of levels) { if (L.size <= spp) lvl = L; }
    const amp = (h / 2 - 10) * norm;
    const played = ctx.createLinearGradient(0, top, 0, top + h);
    played.addColorStop(0, '#64d2ff'); played.addColorStop(0.5, '#0a84ff'); played.addColorStop(1, '#64d2ff');
    const rest = 'rgba(235,235,245,0.32)';
    let cur = null;
    const playX = this.t2x(Player.t);
    const endX = Math.min(W, this.t2x(len / sr));
    for (let x = Math.max(0, Math.floor(this.t2x(0))); x < endX; x++) {
      const s0 = this.x2t(x) * sr;
      const s1 = s0 + spp;
      let lo = 1, hi = -1;
      if (!lvl) {
        const a = Math.max(0, Math.floor(s0)), b = Math.min(len, Math.max(a + 1, Math.ceil(s1)));
        for (let i = a; i < b; i++) { const v = mono[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
      } else {
        const a = Math.max(0, Math.floor(s0 / lvl.size));
        const b = Math.min(lvl.min.length, Math.max(a + 1, Math.ceil(s1 / lvl.size)));
        for (let i = a; i < b; i++) { if (lvl.min[i] < lo) lo = lvl.min[i]; if (lvl.max[i] > hi) hi = lvl.max[i]; }
      }
      if (hi < lo) continue;
      const y1 = mid - hi * amp, y2 = mid - lo * amp;
      const want = x < playX ? played : rest;
      if (want !== cur) { ctx.fillStyle = want; cur = want; }
      ctx.fillRect(x, y1, 1, Math.max(1, y2 - y1));
    }
  },

  drawFormationTrack(ctx, W) {
    const p = App.project;
    const kfs = p.keyframes;
    const barY = TL.FORM_Y + 56, barH = 14;
    const items = this.layoutKeyframes();

    // 구간 바
    const drawBar = (x0, x1, moving, dim, label) => {
      if (x1 < 0 || x0 > W) return;
      const a = Math.max(x0, -2), b = Math.min(x1, W + 2);
      if (b - a < 1) return;
      if (moving) {
        const g = ctx.createLinearGradient(a, 0, b, 0);
        g.addColorStop(0, 'rgba(10,132,255,0.9)');
        g.addColorStop(1, 'rgba(191,90,242,0.9)');
        ctx.fillStyle = g;
      } else {
        ctx.fillStyle = dim ? 'rgba(255,255,255,0.05)' : 'rgba(255,255,255,0.12)';
      }
      roundRect(ctx, a + 1, barY, b - a - 2, barH, barH / 2);
      ctx.fill();
      if (label && b - a > 46) {
        ctx.fillStyle = moving ? '#fff' : 'rgba(235,235,245,0.55)';
        ctx.font = `700 10px ${CANVAS_FONT}`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(label, (a + b) / 2, barY + barH / 2 + 0.5);
      }
    };
    if (kfs.length) {
      drawBar(this.t2x(0), items[0].x, false, true);
      for (let i = 0; i < kfs.length - 1; i++) {
        const mv = App.formationsDiffer(kfs[i], kfs[i + 1]);
        drawBar(items[i].x, items[i + 1].x, mv, false, mv ? `이동 ${(kfs[i + 1].t - kfs[i].t).toFixed(2)}s` : '유지');
      }
      drawBar(items[items.length - 1].x, this.t2x(App.duration()), false, true);
    }

    // 키프레임 마커 + 썸네일
    for (const it of items) {
      if (it.x < -120 || it.x > W + 10) continue;
      const sel = it.k.id === App.selectedKfId;
      const hov = it.k.id === this.hoverKfId;
      const x = Math.round(it.x) + 0.5;
      ctx.strokeStyle = sel ? 'rgba(255,214,10,0.95)' : 'rgba(255,214,10,0.4)';
      ctx.lineWidth = sel ? 2 : 1;
      ctx.beginPath(); ctx.moveTo(x, TL.FORM_Y + 4); ctx.lineTo(x, TL.AUDIO_Y - 4); ctx.stroke();

      if (it.showThumb) {
        const r = it.thumb;
        ctx.fillStyle = 'rgba(20,20,34,0.7)';
        roundRect(ctx, r.x, r.y, r.w, r.h, 9); ctx.fill();
        drawMiniFormation(ctx, r.x, r.y, r.w, r.h, p.cols, p.rows, p.dancers, it.k.pos);
        ctx.strokeStyle = sel ? '#ffd60a' : hov ? 'rgba(255,214,10,0.7)' : 'rgba(255,255,255,0.16)';
        ctx.lineWidth = sel ? 2 : 1;
        roundRect(ctx, r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1, 9); ctx.stroke();
      }

      // 다이아몬드
      const cy = barY + barH / 2;
      const s = sel || hov ? 7 : 6;
      ctx.fillStyle = sel ? '#fff3b0' : '#ffd60a';
      ctx.strokeStyle = 'rgba(20,20,34,0.9)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, cy - s); ctx.lineTo(x + s, cy); ctx.lineTo(x, cy + s); ctx.lineTo(x - s, cy);
      ctx.closePath(); ctx.fill(); ctx.stroke();
    }

    if (!kfs.length) {
      ctx.fillStyle = 'rgba(235,235,245,0.38)';
      ctx.font = `500 12px ${CANVAS_FONT}`;
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText('키프레임 없음', 22, TL.FORM_Y + TL.FORM / 2);
    }
  },

  drawScrollbar(ctx, W) {
    const y = TL.SCROLL_Y;
    const th = this.thumbRect();
    ctx.fillStyle = this.drag?.type === 'scroll' ? 'rgba(255,255,255,0.42)' : 'rgba(255,255,255,0.22)';
    roundRect(ctx, th.x + 2, y + 4, th.w - 4, TL.SCROLL - 8, 3);
    ctx.fill();
    // 스크롤바 위 키프레임 위치 표시
    const dur = Math.max(0.001, App.duration());
    ctx.fillStyle = 'rgba(255,214,10,0.85)';
    for (const k of App.project.keyframes) ctx.fillRect(Math.round((k.t / dur) * (W - 1)), y + 1, 1.5, 3);
    ctx.fillStyle = '#ff375f';
    ctx.fillRect(Math.round((Player.t / dur) * (W - 1)), y + 1, 1.5, TL.SCROLL - 2);
  },
};
