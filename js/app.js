'use strict';

const STORAGE_KEY = 'choreography.autosave.v1';
const $ = (id) => document.getElementById(id);

/* =========================================================
 * 프로젝트 데이터
 * project = {
 *   version, name, cols, rows, snap, easing, showPaths, showNames,
 *   bpm, beatOffset, beatSnap, duration(노래 없을 때), audioName,
 *   dancers: [{id, name, color}],
 *   keyframes: [{id, t, pos: {dancerId: [x, y]}}]   // t 오름차순
 * }
 * ========================================================= */
const App = {
  project: null,
  audioBuffer: null,
  audioName: null,
  selectedKfId: null,
  clipboard: null,
  history: [],
  future: [],
  _renderQueued: false,
  _saveTimer: null,
  _editSnapshot: null,
  focusArea: 'stage',   // 마지막으로 클릭한 곳: 'stage' | 'timeline' (방향키 동작 결정)

  /* ---------- 시작 ---------- */
  init() {
    this.buildSegments();
    Stage.init();
    Timeline.init();
    this.bindUI();
    this.restore();
  },

  duration() {
    if (this.audioBuffer) return this.audioBuffer.duration;
    return this.project?.duration || 60;
  },

  /* ---------- 보간 ---------- */
  positionsAt(t) {
    const p = this.project;
    const out = {};
    if (!p) return out;
    const kfs = p.keyframes;
    if (!kfs.length) return out;
    if (t <= kfs[0].t) return clonePos(kfs[0].pos);
    const last = kfs[kfs.length - 1];
    if (t >= last.t) return clonePos(last.pos);
    let i = 0;
    while (i < kfs.length - 1 && kfs[i + 1].t <= t) i++;
    const a = kfs[i], b = kfs[i + 1];
    const span = b.t - a.t;
    const e = span > 1e-6 ? U.ease((t - a.t) / span, p.easing) : 1;
    for (const d of p.dancers) {
      const pa = a.pos[d.id], pb = b.pos[d.id];
      if (!pa && !pb) continue;
      if (!pa || !pb) { out[d.id] = (pa || pb).slice(); continue; }
      out[d.id] = [U.lerp(pa[0], pb[0], e), U.lerp(pa[1], pb[1], e)];
    }
    return out;
  },

  currentPositions() { return this.positionsAt(Player.t); },

  /** t 이후에 오는 첫 키프레임의 위치 (동선 미리보기용) */
  nextKeyframePositions(t) {
    const k = this.project.keyframes.find(k => k.t > t + 1e-4);
    return k ? k.pos : null;
  },

  formationsDiffer(a, b) {
    for (const d of this.project.dancers) {
      const pa = a.pos[d.id], pb = b.pos[d.id];
      if (!pa || !pb) continue;
      if (Math.abs(pa[0] - pb[0]) > 1e-4 || Math.abs(pa[1] - pb[1]) > 1e-4) return true;
    }
    return false;
  },

  snapTime(t, noSnap) {
    const p = this.project;
    if (noSnap) return t;
    if (p.beatSnap && p.bpm > 0) {
      const beat = 60 / p.bpm, off = p.beatOffset || 0;
      return off + Math.round((t - off) / beat) * beat;
    }
    return Math.round(t * 30) / 30; // 1/30초(프레임) 단위
  },

  /* ---------- 키프레임 ---------- */
  sortKeyframes() { this.project.keyframes.sort((a, b) => a.t - b.t); },

  findKeyframeAt(t) {
    return this.project.keyframes.find(k => Math.abs(k.t - t) < 1 / 60) || null;
  },

  /** 현재 시간에 키프레임이 있으면 그것을, 없으면 현재 보간 위치로 새로 만든다 */
  ensureKeyframeAt(t) {
    let kf = this.findKeyframeAt(t);
    if (!kf) {
      kf = { id: U.uid(), t: Math.round(t * 1000) / 1000, pos: clonePos(this.positionsAt(t)) };
      this.project.keyframes.push(kf);
      this.sortKeyframes();
    }
    return kf;
  },

  addKeyframe() {
    if (!this.project) return;
    if (Player.playing) Player.pause();
    const existing = this.findKeyframeAt(Player.t);
    if (existing) { this.selectKeyframe(existing.id); this.toast('이 위치에는 이미 키프레임이 있어요'); return; }
    this.checkpoint();
    const kf = this.ensureKeyframeAt(Player.t);
    this.selectKeyframe(kf.id, false);
    this.changed(true);
    this.toast(`키프레임 추가 · ${U.fmtTime(kf.t)}`);
  },

  deleteKeyframe(id) {
    const p = this.project;
    const idx = p.keyframes.findIndex(k => k.id === id);
    if (idx < 0) return;
    if (p.keyframes.length <= 1) { this.toast('마지막 키프레임은 삭제할 수 없어요'); return; }
    this.checkpoint();
    p.keyframes.splice(idx, 1);
    if (this.selectedKfId === id) this.selectedKfId = null;
    this.changed(true);
    this.toast('키프레임을 삭제했어요 · Ctrl+Z로 되돌리기');
  },

  selectKeyframe(id, rerender = true) {
    this.selectedKfId = id;
    if (rerender) { this.renderKfInfo(); this.requestRender(); }
  },

  jumpKeyframe(dir) {
    const kfs = this.project.keyframes;
    const t = Player.t;
    const k = dir > 0 ? kfs.find(k => k.t > t + 1e-3) : [...kfs].reverse().find(k => k.t < t - 1e-3);
    if (k) { Player.seek(k.t); this.selectKeyframe(k.id); }
  },

  copyFormation() {
    if (!this.project) return;
    this.clipboard = clonePos(this.currentPositions());
    this.toast('현재 포메이션을 복사했어요');
  },

  pasteFormation() {
    if (!this.project || !this.clipboard) { this.toast('복사한 포메이션이 없어요'); return; }
    if (Player.playing) Player.pause();
    this.checkpoint();
    const kf = this.ensureKeyframeAt(Player.t);
    for (const d of this.project.dancers) if (this.clipboard[d.id]) kf.pos[d.id] = this.clipboard[d.id].slice();
    this.selectKeyframe(kf.id, false);
    this.changed(true);
    this.toast(`포메이션 붙여넣기 · ${U.fmtTime(kf.t)}`);
  },

  nudgeSelected(dx, dy) {
    const p = this.project;
    const ids = [...Stage.selected];
    if (!ids.length) return;
    if (Player.playing) Player.pause();
    this.checkpoint();
    const kf = this.ensureKeyframeAt(Player.t);
    for (const id of ids) {
      const q = kf.pos[id];
      if (!q) continue;
      kf.pos[id] = [round4(U.clamp(q[0] + dx, 0, p.cols)), round4(U.clamp(q[1] + dy, 0, p.rows))];
    }
    this.selectKeyframe(kf.id, false);
    this.changed(true);
  },

  /* ---------- 댄서 ---------- */
  addDancer() {
    const p = this.project;
    this.checkpoint();
    const i = p.dancers.length;
    const used = new Set(p.dancers.map(d => d.color));
    const color = PALETTE.find(c => !used.has(c)) || PALETTE[i % PALETTE.length];
    const d = { id: U.uid(), name: `댄서 ${i + 1}`, color };
    p.dancers.push(d);
    for (const k of p.keyframes) k.pos[d.id] = freeSpot(p, k.pos);
    Stage.selected = new Set([d.id]);
    this.changed(true);
  },

  removeDancer(id) {
    const p = this.project;
    if (p.dancers.length <= 1) { this.toast('댄서는 최소 1명 필요해요'); return; }
    this.checkpoint();
    p.dancers = p.dancers.filter(d => d.id !== id);
    for (const k of p.keyframes) delete k.pos[id];
    Stage.selected.delete(id);
    this.changed(true);
    this.toast('댄서를 삭제했어요 · Ctrl+Z로 되돌리기');
  },

  focusDancerName(id) {
    const row = [...$('dancerList').children].find(el => el.dataset.id === id);
    const inp = row && row.querySelector('.name');
    if (!inp) return;
    row.scrollIntoView({ block: 'nearest' });
    inp.focus(); inp.select();
  },

  /* ---------- 댄서 색상 ---------- */
  /** id 의 댄서 색을 고르는 팝오버. 그 댄서가 여러 명 선택에 포함돼 있으면 선택된 모두에 적용 */
  openColorPop(id, x, y) {
    const p = this.project;
    if (!p) return;
    const ids = Stage.selected.has(id) && Stage.selected.size > 1 ? [...Stage.selected] : [id];
    this._colorIds = ids;
    this._colorCheckpointed = false;
    const d = p.dancers.find(q => q.id === id);
    $('cpTitle').textContent = ids.length > 1 ? `색상 · ${ids.length}명` : `색상 · ${d ? d.name : ''}`;
    const grid = $('cpGrid');
    grid.innerHTML = '';
    for (const c of PALETTE) {
      const b = document.createElement('button');
      b.style.setProperty('--c', c);
      b.dataset.c = c;
      b.title = c;
      if (d && d.color.toLowerCase() === c) b.classList.add('on');
      b.onclick = () => { this.applyColor(c, true); this.closeColorPop(); };
      grid.appendChild(b);
    }
    $('cpCustom').value = d ? d.color : PALETTE[0];
    const pop = $('colorPop');
    pop.classList.remove('hidden');
    const w = pop.offsetWidth, h = pop.offsetHeight;
    pop.style.left = U.clamp(x, 8, window.innerWidth - w - 8) + 'px';
    pop.style.top = U.clamp(y, 8, window.innerHeight - h - 8) + 'px';
  },

  closeColorPop() {
    $('colorPop').classList.add('hidden');
    if (this._colorCheckpointed) this.save();
    this._colorIds = null;
  },

  applyColor(color, persist) {
    const p = this.project;
    if (!p || !this._colorIds) return;
    if (!this._colorCheckpointed) { this.checkpoint(); this._colorCheckpointed = true; }
    for (const d of p.dancers) if (this._colorIds.includes(d.id)) d.color = color;
    for (const b of $('cpGrid').children) b.classList.toggle('on', b.dataset.c === color.toLowerCase());
    if (persist) this.changed(true);
    else {
      for (const el of $('dancerList').children) {
        const dd = p.dancers.find(q => q.id === el.dataset.id);
        const sw = el.querySelector('.swatch');
        if (dd && sw) sw.style.setProperty('--c', dd.color);
      }
      this.requestRender();
    }
  },

  resetColors() {
    const p = this.project;
    if (!p) return;
    this.checkpoint();
    p.dancers.forEach((d, i) => { d.color = PALETTE[i % PALETTE.length]; });
    this.closeColorPop();
    this.changed(true);
    this.toast('모든 댄서를 기본 색으로 바꿨어요 · Ctrl+Z로 되돌리기');
  },

  /** 확인 창 (Promise<boolean>) */
  confirm(msg, okLabel = '확인') {
    return new Promise(resolve => {
      $('cfMsg').textContent = msg;
      $('cfOk').textContent = okLabel;
      const done = (v) => { this.closeModal('confirmModal'); $('cfOk').onclick = $('cfCancel').onclick = null; resolve(v); };
      $('cfOk').onclick = () => done(true);
      $('cfCancel').onclick = () => done(false);
      this._confirmDone = done;
      this.openModal('confirmModal');
      $('cfOk').focus();
    });
  },

  hasWork() {
    const p = this.project;
    return !!p && (p.keyframes.length > 1 || this.history.length > 0);
  },

  setStageSize(cols, rows) {
    const p = this.project;
    cols = U.clamp(Math.round(cols) || p.cols, 1, 40);
    rows = U.clamp(Math.round(rows) || p.rows, 1, 40);
    if (cols === p.cols && rows === p.rows) return;
    this.checkpoint();
    // 중앙 기준으로 유지
    const dx = (cols - p.cols) / 2, dy = (rows - p.rows) / 2;
    for (const k of p.keyframes) {
      for (const id in k.pos) {
        const q = k.pos[id];
        k.pos[id] = [round4(U.clamp(q[0] + dx, 0, cols)), round4(U.clamp(q[1] + dy, 0, rows))];
      }
    }
    p.cols = cols; p.rows = rows;
    this.changed(true);
  },

  /* ---------- 프로젝트 생성 / 로드 ---------- */
  newProject({ name, cols, rows, count }) {
    Player.pause();
    const dancers = Array.from({ length: count }, (_, i) => ({
      id: U.uid(), name: `댄서 ${i + 1}`, color: PALETTE[i % PALETTE.length],
    }));
    const project = {
      version: 1, name: name || '새 안무', cols, rows,
      snap: 0.5, easing: 'smooth', showPaths: true, showNames: true,
      bpm: 0, beatOffset: 0, beatSnap: false,
      duration: 60, audioName: null,
      dancers,
      keyframes: [{ id: U.uid(), t: 0, pos: defaultLayout(dancers, cols, rows) }],
    };
    this.setProject(project, { keepAudio: false });
    this.clearAudio();
  },

  setProject(project, { keepAudio } = {}) {
    Player.pause();
    this.project = normalizeProject(project);
    this.history = []; this.future = [];
    this.selectedKfId = null;
    Stage.selected = new Set();
    if (!keepAudio) { this.audioBuffer = null; this.audioName = null; Timeline.setAudio(null); }
    Player.t = 0;
    $('welcome').classList.add('hidden');
    Timeline.fit();
    this.refreshUI();
    this.save();
  },

  clearAudio() {
    this.audioBuffer = null;
    this.audioName = null;
    if (this.project) this.project.audioName = null;
    Timeline.setAudio(null);
    IDB.del('audio').catch(() => {});
    this.refreshUI();
  },

  async loadAudioFile(file, { persist = true } = {}) {
    const status = $('songStatus');
    status.textContent = `"${file.name}" 불러오는 중…`;
    try {
      const ab = await file.arrayBuffer();
      const buf = await decodeAudio(Player.ctx(), ab);
      Player.pause();
      this.audioBuffer = buf;
      this.audioName = file.name;
      this.project.audioName = file.name;
      Timeline.setAudio(buf);
      if (Player.t > buf.duration) Player.t = 0;
      if (persist) IDB.put('audio', { name: file.name, blob: file }).catch(() => {});
      Timeline.fit();
      this.refreshUI();
      this.save();
      status.textContent = '';
      return true;
    } catch (err) {
      console.error(err);
      status.textContent = '이 파일은 재생할 수 없는 형식이에요. 다른 파일을 선택해 주세요.';
      return false;
    }
  },

  save() {
    clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => {
      if (!this.project) return;
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(this.project)); } catch (_) {}
    }, 250);
  },

  async restore() {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'); } catch (_) {}
    if (!saved || !saved.dancers) {
      $('welcome').classList.remove('hidden');
      this.refreshUI();
      return;
    }
    this.setProject(saved, { keepAudio: false });
    if (saved.audioName) {
      try {
        const rec = await IDB.get('audio');
        if (rec && rec.blob && rec.name === saved.audioName) {
          await this.loadAudioFile(new File([rec.blob], rec.name, { type: rec.blob.type }), { persist: false });
        } else {
          this.project.audioName = saved.audioName;
          this.toast(`노래 "${saved.audioName}"를 다시 선택해 주세요`);
        }
      } catch (_) {}
    }
  },

  exportProjectFile() {
    if (!this.project) return;
    const blob = new Blob([JSON.stringify(this.project, null, 2)], { type: 'application/json' });
    U.download(blob, `${U.safeFileName(this.project.name)}.choreo.json`);
  },

  async importProjectFile(file) {
    try {
      const data = JSON.parse(await file.text());
      if (!data || !Array.isArray(data.dancers) || !Array.isArray(data.keyframes)) throw new Error('bad');
      const keepAudio = this.audioBuffer && data.audioName && data.audioName === this.audioName;
      this.setProject(data, { keepAudio });
      if (!keepAudio) {
        IDB.del('audio').catch(() => {});
        if (data.audioName) {
          this.project.audioName = data.audioName;
          this.openModal('songModal');
          $('songStatus').textContent = `이 프로젝트의 노래: "${data.audioName}" — 같은 파일을 선택해 주세요.`;
        }
      }
      this.toast('프로젝트를 불러왔어요');
    } catch (err) {
      console.error(err);
      this.toast('프로젝트 파일을 읽을 수 없어요');
    }
  },

  /* ---------- 실행 취소 ---------- */
  snapshot() { return JSON.stringify(this.project); },

  checkpoint() {
    if (!this.project) return;
    this.history.push(this.snapshot());
    if (this.history.length > 200) this.history.shift();
    this.future = [];
    this.updateUndoButtons();
  },

  beginEdit() { this._editSnapshot = this.project ? this.snapshot() : null; },
  commitEdit() {
    if (this._editSnapshot && this._editSnapshot !== this.snapshot()) {
      this.history.push(this._editSnapshot);
      this.future = [];
      this.updateUndoButtons();
    }
    this._editSnapshot = null;
  },

  undo() {
    if (!this.history.length) return;
    this.future.push(this.snapshot());
    this.project = JSON.parse(this.history.pop());
    this.afterHistory();
  },
  redo() {
    if (!this.future.length) return;
    this.history.push(this.snapshot());
    this.project = JSON.parse(this.future.pop());
    this.afterHistory();
  },
  afterHistory() {
    if (this.selectedKfId && !this.project.keyframes.some(k => k.id === this.selectedKfId)) this.selectedKfId = null;
    const ids = new Set(this.project.dancers.map(d => d.id));
    Stage.selected = new Set([...Stage.selected].filter(id => ids.has(id)));
    this.refreshUI();
    this.save();
  },

  /* ---------- 변경 알림 / 렌더 ---------- */
  changed(persist) {
    if (persist) {
      this.save();
      this.refreshUI();
    } else {
      this.renderDancerCoords();
      this.requestRender();
    }
  },

  selectionChanged() {
    this.renderDancerList();
    this.requestRender();
  },

  onPlayState() {
    const b = $('btnPlay');
    b.textContent = Player.playing ? '❚❚' : '▶';
    b.classList.toggle('on', Player.playing);
  },

  /** select.seg-src 를 iOS 세그먼트 컨트롤로 */
  buildSegments() {
    document.querySelectorAll('select.seg-src').forEach(sel => {
      const seg = document.createElement('div');
      seg.className = 'seg';
      seg.dataset.for = sel.id;
      for (const opt of sel.options) {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = opt.textContent;
        b.dataset.value = opt.value;
        b.onclick = () => {
          if (sel.value === opt.value) return;
          sel.value = opt.value;
          sel.dispatchEvent(new Event('change'));
          this.syncSegments();
        };
        seg.appendChild(b);
      }
      sel.after(seg);
    });
  },
  syncSegments() {
    document.querySelectorAll('.seg').forEach(seg => {
      const sel = $(seg.dataset.for);
      for (const b of seg.children) b.classList.toggle('on', b.dataset.value === sel.value);
    });
  },

  requestRender() {
    if (this._renderQueued) return;
    this._renderQueued = true;
    requestAnimationFrame(() => {
      this._renderQueued = false;
      Stage.render();
      Timeline.render();
      this.renderTime();
    });
  },

  _lastCoordT: -1,
  renderTime() {
    const t = Player.t;
    $('timeDisplay').innerHTML = `${U.fmtTime(t)}<span class="dim"> / ${U.fmtTime(this.duration())}</span>`;
    // 재생 중 좌표 표시는 가볍게 갱신
    if (Math.abs(t - this._lastCoordT) > 0.05 || !Player.playing) { this._lastCoordT = t; this.renderDancerCoords(); }
    const kf = this.project ? this.findKeyframeAt(t) : null;
    const hint = $('stageHint');
    if (!this.project) hint.textContent = '';
    else if (Player.playing) hint.textContent = '';
    else if (kf) hint.innerHTML = `<b>◆ 키프레임 ${U.fmtTime(kf.t)}</b> · 동그라미를 드래그해 위치를 수정하세요`;
    else hint.innerHTML = `${U.fmtTime(t)} · 동그라미를 옮기면 이 시간에 키프레임이 생겨요`;
  },

  refreshUI() {
    const p = this.project;
    const has = !!p;
    for (const id of ['btnSong', 'btnSave', 'btnExport', 'btnAddKf', 'btnCopy', 'btnPaste', 'btnPlay', 'btnToStart', 'btnPrevKf', 'btnNextKf', 'btnAddDancer', 'btnZoomIn', 'btnZoomOut', 'btnZoomFit']) {
      $(id).disabled = !has;
    }
    $('projectName').textContent = has ? p.name : '동선 편집기';
    document.title = has ? `${p.name} · 동선 편집기` : '동선 편집기';
    $('songName').textContent = this.audioName ? `♪ ${this.audioName}` : (has && p.audioName ? `♪ ${p.audioName} (다시 선택 필요)` : '');
    if (has) {
      setVal('inCols', p.cols); setVal('inRows', p.rows);
      setVal('inSnap', String(p.snap)); setVal('inEasing', p.easing);
      $('inPaths').checked = !!p.showPaths; $('inNames').checked = !!p.showNames;
      setVal('inBpm', p.bpm > 0 ? p.bpm : ''); setVal('inBeatOffset', p.beatOffset || 0);
      $('inBeatSnap').checked = !!p.beatSnap;
      this.syncSegments();
    }
    this.renderDancerList();
    this.renderKfInfo();
    this.updateUndoButtons();
    this.requestRender();
  },

  updateUndoButtons() {
    $('btnUndo').disabled = !this.history.length;
    $('btnRedo').disabled = !this.future.length;
  },

  renderDancerList() {
    const list = $('dancerList');
    const p = this.project;
    if (!p) { list.innerHTML = ''; $('dancerCount').textContent = ''; return; }
    $('dancerCount').textContent = `${p.dancers.length}명`;
    // 입력 중이면 DOM 을 갈아엎지 않고 선택 표시만 갱신
    const focused = document.activeElement && list.contains(document.activeElement);
    const sameIds = [...list.children].map(el => el.dataset.id).join() === p.dancers.map(d => d.id).join();
    if (focused && sameIds) {
      for (const el of list.children) el.classList.toggle('sel', Stage.selected.has(el.dataset.id));
      return;
    }
    list.innerHTML = '';
    p.dancers.forEach((d, i) => {
      const row = document.createElement('div');
      row.className = 'dancer-row' + (Stage.selected.has(d.id) ? ' sel' : '');
      row.dataset.id = d.id;
      row.innerHTML = `
        <button class="swatch" style="--c:${d.color}" title="색상 바꾸기"></button>
        <span class="num">${i + 1}</span>
        <input type="text" class="name" maxlength="20">
        <span class="coord"></span>
        <button class="del" title="댄서 삭제">✕</button>`;
      row.querySelector('.name').value = d.name;
      list.appendChild(row);
    });
    this.renderDancerCoords();
  },

  renderDancerCoords() {
    const p = this.project;
    if (!p) return;
    const pos = this.currentPositions();
    for (const el of $('dancerList').children) {
      const q = pos[el.dataset.id];
      const c = el.querySelector('.coord');
      if (!c || !q) continue;
      const [x, y] = displayCoord(q[0], q[1], p.cols, p.rows);
      c.textContent = `${fmtC(x)}, ${fmtC(y)}`;
    }
  },

  renderKfInfo() {
    const el = $('kfInfo');
    const p = this.project;
    if (!p) { el.innerHTML = ''; return; }
    const kf = p.keyframes.find(k => k.id === this.selectedKfId);
    const n = p.keyframes.length;
    if (!kf) {
      el.innerHTML = `<div class="kf-empty">총 <b>${n}개</b> · 타임라인의 ◆를 눌러 선택하세요.<br>
        빨간 재생헤드를 원하는 초로 옮긴 뒤 무대의 동그라미를 끌면 그 시간에 키프레임이 생겨요.</div>`;
      return;
    }
    const idx = p.keyframes.indexOf(kf) + 1;
    const tt = U.fmtTime(kf.t);
    el.innerHTML = `
      <div class="kf-big"><span class="t">${tt}</span><span class="kf-badge">◆ ${idx} / ${n}</span></div>
      <div class="kf-edit"><label>시간 <input id="kfTime" type="number" step="0.01" min="0" value="${kf.t.toFixed(2)}"> 초</label></div>
      <div class="kf-btns">
        <button id="kfGo" class="pill sm">여기로 이동</button>
        <button id="kfDel" class="pill sm danger">삭제</button>
      </div>`;
    $('kfGo').onclick = () => { Player.seek(kf.t); };
    $('kfDel').onclick = () => this.deleteKeyframe(kf.id);
    const inp = $('kfTime');
    inp.onchange = () => {
      let t = parseFloat(inp.value);
      if (!isFinite(t)) { inp.value = kf.t.toFixed(2); return; }
      t = U.clamp(t, 0, this.duration());
      if (p.keyframes.some(k => k !== kf && Math.abs(k.t - t) < 1 / 60)) { this.toast('그 시간에는 이미 키프레임이 있어요'); inp.value = kf.t.toFixed(2); return; }
      this.checkpoint();
      kf.t = Math.round(t * 1000) / 1000;
      this.sortKeyframes();
      Player.seek(kf.t);
      this.changed(true);
    };
  },

  /* ---------- 모달 ---------- */
  openModal(id) {
    $(id).classList.remove('hidden');
    if (id === 'createModal') { this.drawCreatePreview(); $('cName').focus(); $('cName').select(); }
    if (id === 'songModal') $('songStatus').textContent = '';
  },
  closeModal(id) { $(id).classList.add('hidden'); },

  drawCreatePreview() {
    const c = $('cPreview');
    const dpr = window.devicePixelRatio || 1;
    c.width = c.clientWidth * dpr; c.height = c.clientHeight * dpr;
    const ctx = c.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const cols = U.clamp(parseInt($('cCols').value) || 8, 1, 40);
    const rows = U.clamp(parseInt($('cRows').value) || 6, 1, 40);
    const count = U.clamp(parseInt($('cCount').value) || 1, 1, 40);
    const dancers = Array.from({ length: count }, (_, i) => ({ id: 'd' + i, name: '', color: PALETTE[i % PALETTE.length] }));
    const L = computeStageLayout(c.clientWidth, c.clientHeight, cols, rows, { padX: 30, padTop: 22, padBottom: 30 });
    drawStage(ctx, L, { dancers, positions: defaultLayout(dancers, cols, rows), snap: 0.5, scale: 0.85 });
  },

  /* ---------- 렌더링 모달 ---------- */
  openExport() {
    if (!this.project) return;
    Player.pause();
    $('exportSetup').classList.remove('hidden');
    $('exportRun').classList.add('hidden');
    $('exportDone').classList.add('hidden');
    setVal('eStart', 0);
    setVal('eEnd', this.duration().toFixed(2));
    $('ePaths').checked = !!this.project.showPaths;
    $('eNames').checked = !!this.project.showNames;
    const mime = Exporter.pickMime();
    $('eStartBtn').disabled = mime === null;
    this.openModal('exportModal');
    if (mime === null) this.toast('이 브라우저는 동영상 녹화를 지원하지 않아요 (Chrome 권장)');
  },

  async startExport() {
    const [w, h] = $('eRes').value.split('x').map(Number);
    const dur = this.duration();
    let start = U.clamp(parseFloat($('eStart').value) || 0, 0, dur);
    let end = U.clamp(parseFloat($('eEnd').value) || dur, 0, dur);
    if (end - start < 0.5) { this.toast('구간이 너무 짧아요'); return; }
    $('exportSetup').classList.add('hidden');
    $('exportRun').classList.remove('hidden');
    $('eBar').style.width = '0%';
    $('eStatus').textContent = '렌더링 준비 중…';
    try {
      const res = await Exporter.run({
        width: w, height: h, fps: parseInt($('eFps').value), start, end,
        paths: $('ePaths').checked, names: $('eNames').checked, overlay: $('eOverlay').checked,
        previewParent: $('exportPreview'),
        onProgress: (f, t) => {
          $('eBar').style.width = (f * 100).toFixed(1) + '%';
          $('eStatus').textContent = `렌더링 중… ${U.fmtTime(t, 1)} / ${U.fmtTime(end, 1)}  (${Math.round(f * 100)}%) — 탭을 닫거나 다른 탭으로 옮기지 마세요`;
        },
      });
      $('exportPreview').innerHTML = '';
      if (!res) {
        $('exportRun').classList.add('hidden');
        $('exportSetup').classList.remove('hidden');
        return;
      }
      const url = URL.createObjectURL(res.blob);
      const ext = res.mime.includes('mp4') ? 'mp4' : 'webm';
      const v = $('eVideo');
      if (v.dataset.url) URL.revokeObjectURL(v.dataset.url);
      v.src = url; v.dataset.url = url;
      const a = $('eDownload');
      a.href = url;
      a.download = `${U.safeFileName(this.project.name)}.${ext}`;
      $('eInfo').textContent = `${w}×${h} · ${ext.toUpperCase()} · ${(res.blob.size / 1024 / 1024).toFixed(1)} MB`
        + (ext === 'webm' ? ' · (webm 파일은 대부분의 플레이어/편집 앱에서 열리며, 필요하면 mp4로 변환해 사용하세요)' : '');
      $('exportRun').classList.add('hidden');
      $('exportDone').classList.remove('hidden');
    } catch (err) {
      console.error(err);
      $('eStatus').textContent = '렌더링 실패: ' + (err.message || err);
    }
  },

  /* ---------- 알림 ---------- */
  toast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => el.classList.remove('show'), 1900);
  },

  /* ---------- UI 연결 ---------- */
  bindUI() {
    // 상단
    $('btnNew').onclick = async () => {
      if (this.hasWork() && !(await this.confirm('새 포메이션을 만들면 지금 작업이 사라져요. 먼저 "저장"으로 파일을 받아 두세요.', '새로 만들기'))) return;
      this.openModal('createModal');
    };
    $('wNew').onclick = () => this.openModal('createModal');
    $('btnSong').onclick = () => this.openModal('songModal');
    $('btnSave').onclick = () => this.exportProjectFile();
    $('btnLoad').onclick = async () => {
      if (this.hasWork() && !(await this.confirm('프로젝트를 불러오면 지금 작업이 사라져요. 계속할까요?', '불러오기'))) return;
      $('projectFile').click();
    };
    $('wLoad').onclick = () => $('projectFile').click();
    $('projectFile').onchange = (e) => { const f = e.target.files[0]; if (f) this.importProjectFile(f); e.target.value = ''; };
    $('btnUndo').onclick = () => this.undo();
    $('btnRedo').onclick = () => this.redo();
    $('btnExport').onclick = () => this.openExport();

    // 모달 닫기
    document.querySelectorAll('[data-close]').forEach(b => {
      b.onclick = () => {
        const ov = b.closest('.overlay');
        if (ov.id === 'exportModal' && Exporter.running) return;
        ov.classList.add('hidden');
      };
    });

    // 포메이션 만들기
    for (const id of ['cCols', 'cRows', 'cCount']) $(id).oninput = () => this.drawCreatePreview();
    $('createModal').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('cCreate').click(); } });
    $('silentDur').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('btnSilent').click(); } });
    $('cCreate').onclick = () => {
      const cols = U.clamp(parseInt($('cCols').value) || 8, 1, 40);
      const rows = U.clamp(parseInt($('cRows').value) || 6, 1, 40);
      const count = U.clamp(parseInt($('cCount').value) || 1, 1, 40);
      this.newProject({ name: $('cName').value.trim() || '새 안무', cols, rows, count });
      this.closeModal('createModal');
      this.openModal('songModal');
    };

    // 노래
    $('songFile').onchange = async (e) => {
      const f = e.target.files[0];
      e.target.value = '';
      if (f && await this.loadAudioFile(f)) this.closeModal('songModal');
    };
    const dz = $('dropZone');
    dz.addEventListener('dragover', e => { e.preventDefault(); dz.classList.add('over'); });
    dz.addEventListener('dragleave', () => dz.classList.remove('over'));
    dz.addEventListener('drop', async e => {
      e.preventDefault(); dz.classList.remove('over');
      const f = e.dataTransfer.files[0];
      if (f && await this.loadAudioFile(f)) this.closeModal('songModal');
    });
    $('btnSilent').onclick = () => {
      const d = U.clamp(parseFloat($('silentDur').value) || 60, 5, 1800);
      this.clearAudio();
      this.project.duration = d;
      Player.seek(Math.min(Player.t, d));
      Timeline.fit();
      this.refreshUI(); this.save();
      this.closeModal('songModal');
    };

    // 무대 설정
    const onSize = () => this.setStageSize(parseFloat($('inCols').value), parseFloat($('inRows').value));
    $('inCols').onchange = onSize; $('inRows').onchange = onSize;
    const setProp = (key, val) => { this.checkpoint(); this.project[key] = val; this.changed(true); };
    $('inSnap').onchange = e => setProp('snap', parseFloat(e.target.value));
    $('inEasing').onchange = e => setProp('easing', e.target.value);
    $('inPaths').onchange = e => setProp('showPaths', e.target.checked);
    $('inNames').onchange = e => setProp('showNames', e.target.checked);
    $('inBpm').onchange = e => setProp('bpm', Math.max(0, parseFloat(e.target.value) || 0));
    $('inBeatOffset').onchange = e => setProp('beatOffset', Math.max(0, parseFloat(e.target.value) || 0));
    $('inBeatSnap').onchange = e => {
      if (e.target.checked && !(this.project.bpm > 0)) this.toast('BPM을 먼저 입력해 주세요');
      setProp('beatSnap', e.target.checked);
    };
    // 체크박스 등에 남은 포커스가 Space 단축키를 가로채지 않도록
    document.querySelectorAll('.side input[type=checkbox], .side select').forEach(el => el.addEventListener('change', () => el.blur()));

    // 댄서 목록
    $('btnAddDancer').onclick = () => this.addDancer();
    const list = $('dancerList');
    list.addEventListener('click', e => {
      this.focusArea = 'stage';
      const row = e.target.closest('.dancer-row');
      if (!row) return;
      const id = row.dataset.id;
      if (e.target.closest('.del')) { this.removeDancer(id); return; }
      const sw = e.target.closest('.swatch');
      if (sw) {
        const r = sw.getBoundingClientRect();
        this.openColorPop(id, r.right + 8, r.top - 6);
        return;
      }
      if (e.target.matches('input')) {
        if (!Stage.selected.has(id)) { Stage.selected = new Set([id]); this.selectionChanged(); }
        return;
      }
      if (e.shiftKey || e.metaKey || e.ctrlKey) {
        Stage.selected.has(id) ? Stage.selected.delete(id) : Stage.selected.add(id);
      } else {
        Stage.selected = new Set([id]);
      }
      this.selectionChanged();
    });
    list.addEventListener('focusin', e => { if (e.target.matches('input')) this.beginEdit(); });
    list.addEventListener('input', e => {
      const row = e.target.closest('.dancer-row');
      const d = this.project.dancers.find(x => x.id === row.dataset.id);
      if (!d) return;
      if (e.target.classList.contains('name')) d.name = e.target.value;
      if (e.target.classList.contains('color')) d.color = e.target.value;
      this.requestRender();
    });
    list.addEventListener('change', e => {
      if (e.target.matches('input')) { this.commitEdit(); this.save(); this.beginEdit(); }
    });
    list.addEventListener('focusout', () => this.commitEdit());
    list.addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });

    // 재생 컨트롤
    $('btnPlay').onclick = () => Player.toggle();
    $('btnToStart').onclick = () => Player.seek(0);
    $('btnPrevKf').onclick = () => this.jumpKeyframe(-1);
    $('btnNextKf').onclick = () => this.jumpKeyframe(1);
    $('btnAddKf').onclick = () => this.addKeyframe();
    $('btnCopy').onclick = () => this.copyFormation();
    $('btnPaste').onclick = () => this.pasteFormation();
    $('btnZoomIn').onclick = () => Timeline.zoomCenter(1.6);
    $('btnZoomOut').onclick = () => Timeline.zoomCenter(1 / 1.6);
    $('btnZoomFit').onclick = () => Timeline.fit();
    const vol = $('inVolume');
    const paintVol = () => vol.style.setProperty('--v', (vol.value * 100) + '%');
    vol.oninput = () => { Player.setVolume(parseFloat(vol.value)); paintVol(); };
    paintVol();
    $('btnHelp').onclick = () => this.openModal('helpModal');

    // 색상 팝오버
    $('cpCustom').addEventListener('input', e => this.applyColor(e.target.value, false));
    $('cpCustom').addEventListener('change', e => { this.applyColor(e.target.value, true); });
    $('cpReset').onclick = () => this.resetColors();
    document.addEventListener('pointerdown', e => {
      const pop = $('colorPop');
      if (pop.classList.contains('hidden')) return;
      if (pop.contains(e.target) || e.target.closest('.swatch')) return;
      this.closeColorPop();
    }, true);

    // 렌더링
    $('eStartBtn').onclick = () => this.startExport();
    $('eCancel').onclick = () => Exporter.cancel();
    $('eAgain').onclick = () => {
      $('exportDone').classList.add('hidden');
      $('exportSetup').classList.remove('hidden');
    };

    window.addEventListener('keydown', e => this.onKey(e));
    window.addEventListener('resize', () => this.requestRender());
  },

  onKey(e) {
    if (U.isTyping(e)) return;
    // 슬라이더에 포커스가 있을 때 방향키는 슬라이더용
    if (e.target && e.target.type === 'range' && e.key.startsWith('Arrow')) return;
    const modalOpen = [...document.querySelectorAll('.overlay')].some(o => !o.classList.contains('hidden'));
    if (e.key === 'Escape' && !$('colorPop').classList.contains('hidden')) { this.closeColorPop(); return; }
    if (e.key === 'Escape') {
      if (modalOpen) {
        if (!$('confirmModal').classList.contains('hidden') && this._confirmDone) { this._confirmDone(false); return; }
        for (const o of document.querySelectorAll('.overlay')) {
          if (o.id === 'welcome' || (o.id === 'exportModal' && Exporter.running)) continue;
          o.classList.add('hidden');
        }
      } else { Stage.selected.clear(); this.selectKeyframe(null); this.selectionChanged(); }
      return;
    }
    if (modalOpen || !this.project) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key;

    if (mod && (k === 'z' || k === 'Z')) { e.preventDefault(); e.shiftKey ? this.redo() : this.undo(); return; }
    if (mod && (k === 'y' || k === 'Y')) { e.preventDefault(); this.redo(); return; }
    if (mod && (k === 'c' || k === 'C')) { e.preventDefault(); this.copyFormation(); return; }
    if (mod && (k === 'v' || k === 'V')) { e.preventDefault(); this.pasteFormation(); return; }
    if (mod && (k === 'a' || k === 'A')) { e.preventDefault(); Stage.selected = new Set(this.project.dancers.map(d => d.id)); this.selectionChanged(); return; }
    if (mod && (k === 's' || k === 'S')) { e.preventDefault(); this.exportProjectFile(); return; }
    if (mod) return;

    if (k === ' ') { e.preventDefault(); if (document.activeElement && document.activeElement.tagName === 'BUTTON') document.activeElement.blur(); Player.toggle(); return; }
    if (k === 'k' || k === 'K') { this.addKeyframe(); return; }
    if (k === '[') { this.jumpKeyframe(-1); return; }
    if (k === ']') { this.jumpKeyframe(1); return; }
    if (k === 'Home') { Player.seek(0); return; }
    if (k === 'End') { Player.seek(this.duration()); return; }
    if (k === 'Delete' || k === 'Backspace') {
      if (this.selectedKfId) { e.preventDefault(); this.deleteKeyframe(this.selectedKfId); }
      return;
    }
    const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (arrows[k]) {
      e.preventDefault();
      const [dx, dy] = arrows[k];
      if (Stage.selected.size && this.focusArea === 'stage') {
        const step = (e.shiftKey ? 1 : (this.project.snap || 0.25));
        this.nudgeSelected(dx * step, dy * step);
      } else if (dx) {
        const step = e.shiftKey ? 1 : 0.1;
        Player.seek(Player.t + dx * step);
      }
    }
  },
};

/* ---------- 도우미 ---------- */
function clonePos(pos) {
  const o = {};
  for (const id in pos) o[id] = pos[id].slice();
  return o;
}

function fmtC(v) {
  const r = Math.round(v * 100) / 100;
  return (r > 0 ? '' : '') + (Object.is(r, -0) ? 0 : r);
}

function setVal(id, v) {
  const el = $(id);
  if (document.activeElement !== el) el.value = v;
}

/** 처음 배치: 무대 중앙 근처에 한 줄(넘치면 여러 줄)로 */
function defaultLayout(dancers, cols, rows) {
  const n = dancers.length;
  const perRow = Math.max(1, Math.min(n, Math.max(1, cols - 1)));
  const lines = Math.ceil(n / perRow);
  const pos = {};
  const y0 = rows / 2 - (lines - 1) / 2;
  dancers.forEach((d, i) => {
    const line = Math.floor(i / perRow);
    const inLine = Math.min(perRow, n - line * perRow);
    const j = i - line * perRow;
    const x = cols / 2 + (j - (inLine - 1) / 2);
    const y = y0 + line;
    pos[d.id] = [round4(U.clamp(x, 0, cols)), round4(U.clamp(y, 0, rows))];
  });
  return pos;
}

/** 새 댄서를 놓을 빈 자리 찾기 (중앙 앞쪽부터) */
function freeSpot(p, pos) {
  const taken = Object.values(pos);
  const isFree = (x, y) => taken.every(q => Math.hypot(q[0] - x, q[1] - y) > 0.6);
  const cands = [];
  for (let y = 0; y <= p.rows; y++) for (let x = 0; x <= p.cols; x++) cands.push([x, y]);
  const cx = p.cols / 2, cy = p.rows / 2;
  cands.sort((a, b) => Math.hypot(a[0] - cx, (a[1] - cy) * 1.3) - Math.hypot(b[0] - cx, (b[1] - cy) * 1.3));
  return (cands.find(c => isFree(c[0], c[1])) || [cx, cy]).slice();
}

function normalizeProject(raw) {
  const p = JSON.parse(JSON.stringify(raw));
  p.version = 1;
  p.name = p.name || '새 안무';
  p.cols = U.clamp(parseInt(p.cols) || 8, 1, 40);
  p.rows = U.clamp(parseInt(p.rows) || 6, 1, 40);
  p.snap = [0, 0.25, 0.5, 1].includes(p.snap) ? p.snap : 0.5;
  p.easing = p.easing === 'linear' ? 'linear' : 'smooth';
  p.showPaths = p.showPaths !== false;
  p.showNames = p.showNames !== false;
  p.bpm = Math.max(0, parseFloat(p.bpm) || 0);
  p.beatOffset = Math.max(0, parseFloat(p.beatOffset) || 0);
  p.beatSnap = !!p.beatSnap;
  p.duration = U.clamp(parseFloat(p.duration) || 60, 1, 7200);
  p.dancers = (p.dancers || []).map((d, i) => ({
    id: String(d.id || U.uid()), name: String(d.name ?? `댄서 ${i + 1}`), color: /^#[0-9a-f]{6}$/i.test(d.color) ? d.color : PALETTE[i % PALETTE.length],
  }));
  if (!p.dancers.length) p.dancers.push({ id: U.uid(), name: '댄서 1', color: PALETTE[0] });
  p.keyframes = (p.keyframes || []).filter(k => k && isFinite(k.t)).map(k => ({ id: String(k.id || U.uid()), t: Math.max(0, +k.t), pos: k.pos || {} }));
  if (!p.keyframes.length) p.keyframes.push({ id: U.uid(), t: 0, pos: defaultLayout(p.dancers, p.cols, p.rows) });
  p.keyframes.sort((a, b) => a.t - b.t);
  // 모든 키프레임이 모든 댄서의 위치를 갖도록
  for (const k of p.keyframes) {
    for (const d of p.dancers) {
      const q = k.pos[d.id];
      if (!Array.isArray(q) || !isFinite(q[0]) || !isFinite(q[1])) k.pos[d.id] = freeSpot(p, k.pos);
      else k.pos[d.id] = [U.clamp(+q[0], 0, p.cols), U.clamp(+q[1], 0, p.rows)];
    }
    for (const id in k.pos) if (!p.dancers.some(d => d.id === id)) delete k.pos[id];
  }
  return p;
}

function decodeAudio(ctx, ab) {
  return new Promise((resolve, reject) => {
    const r = ctx.decodeAudioData(ab, resolve, reject);
    if (r && r.then) r.then(resolve, reject);
  });
}

window.addEventListener('DOMContentLoaded', () => App.init());
