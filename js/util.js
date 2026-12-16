'use strict';

// iOS 시스템 컬러 기반
const PALETTE = [
  '#ff453a', '#ff9f0a', '#ffd60a', '#30d158', '#64d2ff', '#0a84ff',
  '#bf5af2', '#ff375f', '#66d4cf', '#5e5ce6', '#ac8e68', '#d1d1d6',
];

const U = {
  clamp(v, a, b) { return Math.max(a, Math.min(b, v)); },
  uid() { return Math.random().toString(36).slice(2, 10); },
  lerp(a, b, p) { return a + (b - a) * p; },

  /** 00:12.34 */
  fmtTime(t, prec = 2) {
    if (!isFinite(t)) t = 0;
    const sign = t < 0 ? '-' : '';
    t = Math.abs(t);
    let m = Math.floor(t / 60);
    let s = t - m * 60;
    // toFixed 반올림으로 60.00 이 되는 것 방지
    if (Number(s.toFixed(prec)) >= 60) { m += 1; s = 0; }
    const width = prec ? 3 + prec : 2;
    return sign + String(m).padStart(2, '0') + ':' + s.toFixed(prec).padStart(width, '0');
  },

  /** 좌표 표시용 숫자 (정수면 정수로, 아니면 소수 둘째자리까지) */
  fmtNum(v) {
    if (Math.abs(v) < 1e-9) return '0';
    const r = Math.round(v * 100) / 100;
    return Number.isInteger(r) ? String(r) : String(r);
  },

  ease(p, mode) {
    p = U.clamp(p, 0, 1);
    if (mode === 'linear') return p;
    return p * p * (3 - 2 * p); // smoothstep
  },

  snap(v, step) {
    if (!step) return v;
    return Math.round(v / step) * step;
  },

  hexToRgb(hex) {
    const h = hex.replace('#', '');
    const n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  },
  rgba(hex, a) {
    const [r, g, b] = U.hexToRgb(hex);
    return `rgba(${r},${g},${b},${a})`;
  },
  textOn(hex) {
    const [r, g, b] = U.hexToRgb(hex);
    return (0.299 * r + 0.587 * g + 0.114 * b) > 150 ? '#111' : '#fff';
  },

  download(blob, filename) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  },

  safeFileName(s) {
    return (s || 'choreography').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'choreography';
  },

  isTyping(e) {
    const el = e.target;
    if (!el) return false;
    const tag = el.tagName;
    if (tag === 'TEXTAREA' || el.isContentEditable) return true;
    if (tag === 'SELECT') return true;
    if (tag === 'INPUT') {
      const type = (el.type || 'text').toLowerCase();
      return !['checkbox', 'range', 'color', 'button', 'file'].includes(type);
    }
    return false;
  },
};

/** 아주 작은 IndexedDB key-value 저장소 (노래 파일 보관용) */
const IDB = {
  _db: null,
  open() {
    if (this._db) return Promise.resolve(this._db);
    return new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) return reject(new Error('no indexedDB'));
      const req = indexedDB.open('choreography', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('kv');
      req.onsuccess = () => { this._db = req.result; resolve(this._db); };
      req.onerror = () => reject(req.error);
    });
  },
  async put(key, value) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },
  async get(key) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('kv', 'readonly');
      const req = tx.objectStore('kv').get(key);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  },
  async del(key) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },
};
