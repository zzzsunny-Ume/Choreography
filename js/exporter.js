'use strict';

/* =========================================================
 * 동영상 렌더링: 캔버스 + 오디오를 MediaRecorder 로 녹화
 * (mp4 를 지원하는 브라우저는 mp4, 아니면 webm)
 * ========================================================= */
const Exporter = {
  running: false,
  _cancel: null,

  pickMime() {
    if (!window.MediaRecorder) return null;
    const c = [
      'video/mp4;codecs=avc1.640028,mp4a.40.2',
      'video/mp4;codecs=avc1.42E01F,mp4a.40.2',
      'video/mp4;codecs=avc1,mp4a.40.2',
      'video/mp4',
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
    ];
    return c.find(m => { try { return MediaRecorder.isTypeSupported(m); } catch (_) { return false; } }) || '';
  },

  drawFrame(ctx, W, H, t, opt) {
    const p = App.project;
    const s = Math.min(W, H) / 720;
    const L = computeStageLayout(W, H, p.cols, p.rows, {
      padX: Math.max(50 * s, W * 0.05),
      padTop: opt.overlay ? 92 * s : 50 * s,
      padBottom: 72 * s,
    });
    drawStage(ctx, L, {
      dancers: p.dancers,
      positions: App.positionsAt(t),
      nextPositions: opt.paths ? App.nextKeyframePositions(t) : null,
      showPaths: opt.paths,
      showNames: opt.names,
      snap: p.snap,
      scale: s,
      bg: 'wallpaper',
    });
    if (opt.overlay) {
      ctx.textBaseline = 'top';
      ctx.textAlign = 'left';
      ctx.fillStyle = '#ffffff';
      ctx.font = `800 ${28 * s}px ${CANVAS_FONT}`;
      ctx.fillText(p.name || '', 34 * s, 26 * s);
      if (App.audioName) {
        ctx.fillStyle = 'rgba(235,235,245,0.6)';
        ctx.font = `500 ${16 * s}px ${CANVAS_FONT}`;
        ctx.fillText('♪ ' + App.audioName.replace(/\.[^.]+$/, ''), 34 * s, 62 * s);
      }
      // 시간 (유리 캡슐)
      ctx.font = `600 ${24 * s}px "SF Mono", ui-monospace, SFMono-Regular, Menlo, monospace`;
      const label = U.fmtTime(t, 2);
      const tw = ctx.measureText(label).width + 30 * s, th = 44 * s;
      ctx.fillStyle = 'rgba(255,255,255,0.1)';
      roundRect(ctx, W - 30 * s - tw, 22 * s, tw, th, th / 2); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.16)'; ctx.lineWidth = 1; ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(label, W - 30 * s - tw / 2, 22 * s + th / 2 + 1);
      // 진행 막대
      const dur = App.duration();
      const bw = W - 68 * s, bx = 34 * s, by = H - 22 * s, bh = 5 * s;
      ctx.fillStyle = 'rgba(255,255,255,0.14)';
      roundRect(ctx, bx, by, bw, bh, bh / 2); ctx.fill();
      const g = ctx.createLinearGradient(bx, 0, bx + bw, 0);
      g.addColorStop(0, '#0a84ff'); g.addColorStop(1, '#bf5af2');
      ctx.fillStyle = g;
      roundRect(ctx, bx, by, Math.max(bh, bw * U.clamp(t / dur, 0, 1)), bh, bh / 2); ctx.fill();
    }
  },

  /**
   * opt: {width, height, fps, start, end, paths, names, overlay, onProgress(frac, t), previewParent}
   * returns Promise<{blob, mime}>
   */
  async run(opt) {
    if (this.running) throw new Error('이미 렌더링 중입니다.');
    const mime = this.pickMime();
    if (mime === null) throw new Error('이 브라우저는 동영상 녹화(MediaRecorder)를 지원하지 않습니다. Chrome 이나 Edge 를 사용해 주세요.');
    this.running = true;

    const canvas = document.createElement('canvas');
    canvas.width = opt.width; canvas.height = opt.height;
    const ctx = canvas.getContext('2d');
    if (opt.previewParent) { opt.previewParent.innerHTML = ''; opt.previewParent.appendChild(canvas); }

    const start = opt.start, end = opt.end;
    this.drawFrame(ctx, opt.width, opt.height, start, opt);

    const vstream = canvas.captureStream(opt.fps);
    const tracks = [...vstream.getVideoTracks()];

    let src = null, actx = null, dest = null;
    if (App.audioBuffer) {
      actx = Player.ctx();
      if (actx.state !== 'running') { try { await actx.resume(); } catch (_) {} }
      dest = actx.createMediaStreamDestination();
      src = actx.createBufferSource();
      src.buffer = App.audioBuffer;
      src.connect(dest);
      tracks.push(...dest.stream.getAudioTracks());
    }

    const stream = new MediaStream(tracks);
    const pixels = opt.width * opt.height;
    const rec = new MediaRecorder(stream, {
      mimeType: mime || undefined,
      videoBitsPerSecond: Math.round(U.clamp(pixels * opt.fps * 0.12, 2.5e6, 16e6)),
      audioBitsPerSecond: 192000,
    });
    const chunks = [];
    rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };

    let cancelled = false;
    const finished = new Promise(resolve => { rec.onstop = resolve; });
    rec.start(500);

    // 녹화 시작 직후의 프레임 누락을 막기 위해 아주 잠깐 대기
    await new Promise(r => setTimeout(r, 120));

    let clock;
    if (src) {
      const at = actx.currentTime + 0.05;
      src.start(at, start);
      clock = () => start + (actx.currentTime - at);
    } else {
      const p0 = performance.now() + 50;
      clock = () => start + (performance.now() - p0) / 1000;
    }

    await new Promise(resolve => {
      this._cancel = () => { cancelled = true; resolve(); };
      const tick = () => {
        if (cancelled) return;
        const t = Math.max(start, clock());
        this.drawFrame(ctx, opt.width, opt.height, Math.min(t, end), opt);
        if (opt.onProgress) opt.onProgress(U.clamp((t - start) / (end - start), 0, 1), t);
        if (t >= end) { resolve(); return; }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });

    // 마지막 프레임이 들어가도록 조금 더 녹화
    if (!cancelled) await new Promise(r => setTimeout(r, 150));
    if (src) { try { src.stop(); } catch (_) {} src.disconnect(); }
    rec.stop();
    await finished;
    tracks.forEach(t => t.stop());
    if (dest) dest.disconnect();
    this.running = false;
    this._cancel = null;
    if (cancelled) return null;
    const type = (mime || 'video/webm').split(';')[0];
    return { blob: new Blob(chunks, { type }), mime: type };
  },

  cancel() { if (this._cancel) this._cancel(); },
};
