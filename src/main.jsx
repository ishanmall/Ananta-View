import React, { Component } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.jsx';

function computePerfBudget() {
  const ua = navigator.userAgent || '';
  const isMobile =
    /Mobi|Android|iPhone|iPad|iPod/i.test(ua) ||
    Boolean(navigator.userAgentData?.mobile) ||
    window.innerWidth < 768;

  const cores = Math.max(1, Math.min(64, navigator.hardwareConcurrency || 4));
  const ramGB = Math.max(1, Math.min(128, navigator.deviceMemory || (isMobile ? 4 : 8)));
  const nativeDpr = window.devicePixelRatio || 1;

  const memScore = Math.min(1, Math.log2(ramGB) / 4);
  const cpuScore = Math.min(1, Math.log2(cores) / 4);
  const power = 0.55 * memScore + 0.45 * cpuScore;

  const maxDpr = isMobile ? (ramGB <= 4 ? 1.25 : 1.5) : (ramGB <= 8 ? 1.5 : 1.75);
  const dpr = Math.min(nativeDpr, maxDpr);
  const tier = power < 0.45 ? 'low' : power < 0.72 ? 'medium' : 'high';

  const vramBudgetMB = Math.min(
    1024,
    Math.max(128, Math.round(ramGB * 1024 * (isMobile ? 0.14 : 0.22)))
  );

  const grassBlades = isMobile
    ? (ramGB <= 4 ? 140000 : 200000)
    : (ramGB <= 8 ? 380000 : 520000);

  return Object.freeze({
    isMobile,
    cores,
    ramGB,
    nativeDpr,
    dpr,
    maxDpr,
    tier,
    power: +power.toFixed(2),
    vramBudgetMB,
    grassBlades,
  });
}

function browserName() {
  const ua = navigator.userAgent || '';
  if (/Edg\//.test(ua)) return 'Edge';
  if (/OPR\/|Opera\//.test(ua)) return 'Opera';
  if (/Firefox\//.test(ua)) return 'Firefox';
  if (/Chrome\//.test(ua)) return 'Chrome';
  if (/Safari\//.test(ua)) return 'Safari';
  return 'Unknown';
}

function platformName() {
  const plat = navigator.userAgentData?.platform || navigator.platform || 'Unknown';
  const mob = navigator.userAgentData?.mobile ? ' mobile' : '';
  return `${plat}${mob}`;
}

function inspectWebGL2(canvas) {
  const empty = { renderer: '—', vendor: '—', webgl: '—', maxTexture: 0, maxSamples: 0, lost: false };
  if (!canvas) return empty;
  const gl = canvas.getContext('webgl2');
  if (!gl) return empty;

  const lost = typeof gl.isContextLost === 'function' ? gl.isContextLost() : false;
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const renderer = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  const vendor = dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR);
  const ver = String(gl.getParameter(gl.VERSION) || '').replace(/^WebGL\s*/i, '');

  return {
    renderer: renderer || '—',
    vendor: vendor || '—',
    webgl: ver || '2.0',
    maxTexture: Number(gl.getParameter(gl.MAX_TEXTURE_SIZE) || 0),
    maxSamples: Number(gl.getParameter(gl.MAX_MAX_SAMPLES ?? gl.MAX_SAMPLES) || 0),
    lost,
  };
}

class DebugOverlay {
  constructor(budget) {
    this.budget = budget;
    this.visible = false;
    this.expanded = true;
    this.rows = new Map();
    this._raf = 0;
    this._timer = 0;
    this._gpu = null;
    this._boundCanvas = null;
    this._contextLost = false;

    this._ring = new Float32Array(180);
    this._scratch = new Float32Array(180);
    this._ringIdx = 0;
    this._ringLen = 0;

    this.fps = 0;
    this.frameMs = 0;
    this.jitterMs = 0;
    this.p95Ms = 0;
    this.low1Fps = 0;

    const style = document.createElement('style');
    style.textContent = `
      .dbg-ov{position:fixed;top:10px;right:10px;width:284px;background:rgba(6,14,22,.86);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);border:1px solid rgba(255,255,255,.16);border-radius:8px;color:#e6f2fa;font:11px/1.42 ui-monospace,Consolas,monospace;z-index:9999;user-select:none}
      .dbg-ov button{width:100%;display:flex;justify-content:space-between;align-items:center;padding:6px 9px;background:0 0;border:0;color:inherit;font:inherit;font-weight:600;cursor:pointer}
      .dbg-ov.col .dbg-b{display:none}
      .dbg-b{padding:0 9px 7px;border-top:1px solid rgba(255,255,255,.1)}
      .dbg-b h2{margin:6px 0 2px;font-size:9.5px;text-transform:uppercase;letter-spacing:.1em;color:#7fb8d8}
      .dbg-r{display:flex;justify-content:space-between;gap:8px}
      .dbg-r output{color:#a8c5d8;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:176px}
      .dbg-warn output{color:#ffcc66}
    `;
    document.head.append(style);

    this.root = document.createElement('aside');
    this.root.className = 'dbg-ov';

    const header = document.createElement('button');
    header.type = 'button';
    this.summary = document.createElement('span');
    this.chevron = document.createElement('span');
    this.chevron.textContent = '−';
    header.append(
      Object.assign(document.createElement('span'), { textContent: 'Debug (F3)' }),
      this.summary,
      this.chevron
    );

    this.body = document.createElement('div');
    this.body.className = 'dbg-b';
    this._addSection('Performance & Math', [
      ['fps', 'FPS / 1% Low'],
      ['frame', 'Avg / σ / p95'],
      ['fill', 'Fill Rate'],
      ['res', 'Canvas / DPR'],
    ]);
    this._addSection('Memory & VRAM', [
      ['heap', 'JS Heap'],
      ['vram', 'Est. FBO VRAM'],
      ['ram', 'RAM / Tier'],
    ]);
    this._addSection('Graphics & System', [
      ['gpu', 'GPU'],
      ['api', 'WebGL2'],
      ['os', 'Platform'],
      ['br', 'Browser'],
    ]);
    this.root.append(header, this.body);

    header.onclick = () => {
      this.expanded = !this.expanded;
      this.root.classList.toggle('col', !this.expanded);
      this.chevron.textContent = this.expanded ? '−' : '+';
    };

    window.addEventListener('keydown', (e) => {
      if (e.code === 'F3' && !e.repeat) {
        e.preventDefault();
        this.setVisible(!this.visible);
      }
    });
  }

  _addSection(title, items) {
    const h = document.createElement('h2');
    h.textContent = title;
    this.body.append(h);
    for (const [k, label] of items) {
      const r = document.createElement('div');
      r.className = 'dbg-r';
      const o = document.createElement('output');
      o.textContent = '—';
      r.append(Object.assign(document.createElement('span'), { textContent: label }), o);
      this.body.append(r);
      this.rows.set(k, { row: r, out: o });
    }
  }

  _set(k, v, title = '', warn = false) {
    const entry = this.rows.get(k);
    if (!entry) return;
    entry.out.textContent = v;
    entry.out.title = title || v;
    entry.row.classList.toggle('dbg-warn', warn);
  }

  _attachCanvasListeners(canvas) {
    if (!canvas || canvas === this._boundCanvas) return;
    this._detachCanvasListeners();
    this._boundCanvas = canvas;
    this._onLost = (e) => {
      e.preventDefault();
      this._contextLost = true;
      this.update();
    };
    this._onRestored = () => {
      this._contextLost = false;
      this._gpu = null;
      this.update();
    };
    canvas.addEventListener('webglcontextlost', this._onLost);
    canvas.addEventListener('webglcontextrestored', this._onRestored);
  }

  _detachCanvasListeners() {
    if (!this._boundCanvas) return;
    this._boundCanvas.removeEventListener('webglcontextlost', this._onLost);
    this._boundCanvas.removeEventListener('webglcontextrestored', this._onRestored);
    this._boundCanvas = null;
  }

  _computeStats() {
    const n = this._ringLen;
    if (n < 2) return;

    let mean = 0;
    let m2 = 0;
    for (let i = 0; i < n; i++) {
      const x = this._ring[i];
      this._scratch[i] = x;
      const delta = x - mean;
      mean += delta / (i + 1);
      m2 += delta * (x - mean);
    }

    const slice = this._scratch.subarray(0, n);
    slice.sort();

    const p95Idx = Math.min(n - 1, Math.floor(n * 0.95));
    const low1Idx = Math.max(0, Math.min(n - 1, Math.ceil(n * 0.99) - 1));

    this.frameMs = mean;
    this.fps = mean > 0 ? 1000 / mean : 0;
    this.jitterMs = Math.sqrt(m2 / (n - 1));
    this.p95Ms = slice[p95Idx];
    this.low1Fps = slice[low1Idx] > 0 ? 1000 / slice[low1Idx] : 0;
  }

  setVisible(on) {
    if (on === this.visible) return;
    this.visible = on;

    if (on) {
      document.body.append(this.root);
      this._ringLen = 0;
      this._ringIdx = 0;
      let last = performance.now();

      const tick = (now) => {
        this._raf = requestAnimationFrame(tick);
        const dt = now - last;
        last = now;
        if (dt > 0 && dt < 250) {
          this._ring[this._ringIdx] = dt;
          this._ringIdx = (this._ringIdx + 1) % this._ring.length;
          if (this._ringLen < this._ring.length) this._ringLen++;
        }
      };

      this._raf = requestAnimationFrame(tick);
      this.update();
      this._timer = window.setInterval(() => this.update(), 250);
    } else {
      cancelAnimationFrame(this._raf);
      clearInterval(this._timer);
      this._detachCanvasListeners();
      this.root.remove();
    }
  }

  update() {
    this._computeStats();
    const canvas = document.querySelector('canvas.ev-gl') || document.querySelector('canvas');
    if (canvas) this._attachCanvasListeners(canvas);
    if (!this._gpu && canvas) this._gpu = inspectWebGL2(canvas);

    const gpu = this._gpu || { renderer: '—', vendor: '—', webgl: '—', maxTexture: 0, maxSamples: 0, lost: false };
    const w = canvas ? canvas.width : 0;
    const h = canvas ? canvas.height : 0;
    const mpPerSec = (w * h * this.fps) / 1e6;
    const fboMB = (w * h * 12 * 1.333) / (1024 * 1024);
    const overBudget = fboMB > this.budget.vramBudgetMB;
    const isLost = this._contextLost || gpu.lost;

    this.summary.textContent = isLost ? 'CTX LOST' : `${this.fps.toFixed(0)} FPS`;
    this._set('fps', this.fps ? `${this.fps.toFixed(1)} / ${this.low1Fps.toFixed(0)}` : '—');
    this._set('frame', this.frameMs ? `${this.frameMs.toFixed(1)} · σ${this.jitterMs.toFixed(1)} · ${this.p95Ms.toFixed(1)}` : '—');
    this._set('fill', mpPerSec ? `${mpPerSec.toFixed(1)} MP/s` : '—');
    this._set(
      'res',
      w ? `${w}×${h} · ${this.budget.dpr.toFixed(2)}/${(window.devicePixelRatio || 1).toFixed(2)}x` : '—'
    );

    const mem = performance.memory;
    if (mem) {
      const used = mem.usedJSHeapSize / 1048576;
      const lim = mem.jsHeapSizeLimit / 1048576;
      this._set('heap', `${used.toFixed(0)} / ${lim.toFixed(0)} MB`, '', used / Math.max(lim, 1) > 0.85);
    } else {
      this._set('heap', 'N/A');
    }

    this._set('vram', w ? `${fboMB.toFixed(1)} / ${this.budget.vramBudgetMB} MB` : '—', '', overBudget);
    this._set('ram', `${this.budget.ramGB}GB · ${this.budget.cores}c · ${this.budget.tier}`);
    this._set('gpu', isLost ? 'Context Lost' : gpu.renderer, `${gpu.vendor} · ${gpu.renderer}`, isLost);
    this._set('api', `${gpu.webgl} · ${gpu.maxTexture}px · ${gpu.maxSamples}x`);
    this._set('os', platformName());
    this._set('br', browserName(), navigator.userAgent);
  }
}

class RootErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: 24, color: '#eef6fa', background: '#071420', fontFamily: 'system-ui, sans-serif' }}>
          <h2 style={{ marginTop: 0 }}>Renderer Error</h2>
          <pre style={{ whiteSpace: 'pre-wrap', opacity: 0.85 }}>
            {String(this.state.error?.message || this.state.error)}
          </pre>
          <button
            type="button"
            onClick={() => window.location.reload()}
            style={{ padding: '8px 14px', borderRadius: 6, border: 0, cursor: 'pointer' }}
          >
            Reload
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

const perfBudget = computePerfBudget();
window.__perfBudget = perfBudget;
window.__debug = new DebugOverlay(perfBudget);

createRoot(document.getElementById('root')).render(
  <RootErrorBoundary>
    <App />
  </RootErrorBoundary>
);
