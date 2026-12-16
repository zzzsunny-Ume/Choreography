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
    });
    if (opt.overlay) {
      ctx.textBaseline = 'top';
      ctx.textAlign = 'left';
      ctx.fillStyle = '#ffffff';
      ctx.font = `700 ${28 * s}px system-ui, sans-serif`;
      ctx.fillText(p.name || '', 34 * s, 26 * s);
      if (App.audioName) {
        ctx.fillStyle = 'rgba(200,206,220,0.7)';
        ctx.font = `${16 * s}px system-ui, sans-serif`;
        ctx.fillText('♪ ' + App.audioName.replace(/\.[^.]+$/, ''), 34 * s, 62 * s);
      }
      ctx.textAlign = 'right';
      ctx.fillStyle = '#ffffff';
      ctx.font = `600 ${26 * s}px ui-monospace, SFMono-Regular, Menlo, monospace`;
      ctx.fillText(U.fmtTime(t, 2), W - 34 * s, 26 * s);
      // 진행 막대
      const dur = App.duration();
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(0, H - 6 * s, W, 6 * s);
      ctx.fillStyle = '#6c8cff';
      ctx.fillRect(0, H - 6 * s, W * U.clamp(t / dur, 0, 1), 6 * s);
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
