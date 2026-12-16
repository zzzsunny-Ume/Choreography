'use strict';

/* =========================================================
 * 재생 (Web Audio). 노래가 없으면 시계만 진행.
 * ========================================================= */
const Player = {
  actx: null, gain: null, source: null,
  playing: false,
  t: 0,               // 현재 시간(초) — 정지 중일 때의 위치
  _startCtx: 0, _startPerf: 0, _startOffset: 0,
  volume: 0.9,

  ctx() {
    if (!this.actx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.actx = new AC();
      this.gain = this.actx.createGain();
      this.gain.gain.value = this.volume;
      this.gain.connect(this.actx.destination);
    }
    return this.actx;
  },

  setVolume(v) {
    this.volume = v;
    if (this.gain) this.gain.gain.value = v;
  },

  now() {
    if (!this.playing) return this.t;
    if (this.source) return this._startOffset + (this.actx.currentTime - this._startCtx);
    return this._startOffset + (performance.now() - this._startPerf) / 1000;
  },

  async play() {
    if (this.playing || !App.project) return;
    const dur = App.duration();
    if (this.t >= dur - 0.01) this.t = 0;
    const buf = App.audioBuffer;
    if (buf) {
      const ctx = this.ctx();
      if (ctx.state !== 'running') { try { await ctx.resume(); } catch (_) {} }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(this.gain);
      src.start(0, this.t);
      this.source = src;
      this._startCtx = ctx.currentTime;
    } else {
      this._startPerf = performance.now();
    }
    this._startOffset = this.t;
    this.playing = true;
    App.onPlayState();
    this._loop();
  },

  pause() {
    if (!this.playing) return;
    this.t = U.clamp(this.now(), 0, App.duration());
    this._stopSource();
    this.playing = false;
    App.onPlayState();
    App.requestRender();
  },

  toggle() { this.playing ? this.pause() : this.play(); },

  seek(t) {
    t = U.clamp(t, 0, App.duration());
    if (!Timeline.drag) Timeline.ensureVisible(t);
    if (this.playing) {
      this._stopSource();
      this.playing = false;
      this.t = t;
      this.play();
    } else {
      this.t = t;
    }
    App.requestRender();
  },

  _stopSource() {
    if (this.source) {
      try { this.source.stop(); } catch (_) {}
      this.source.disconnect();
      this.source = null;
    }
  },

  _loop() {
    if (!this.playing) return;
    const t = this.now();
    const dur = App.duration();
    if (t >= dur) {
      this.t = dur;
      this._stopSource();
      this.playing = false;
      App.onPlayState();
      App.requestRender();
      return;
    }
    this.t = t;
    Timeline.follow(t);
    App.requestRender();
    requestAnimationFrame(() => this._loop());
  },
};
