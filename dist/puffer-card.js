// Colour scale from cold (20°C) to hot (95°C)
const STOPS = [
  { t: 20, r:  13, g:  71, b: 161 }, // #0d47a1
  { t: 40, r:   0, g: 172, b: 193 }, // #00acc1
  { t: 60, r: 124, g: 179, b:  66 }, // #7cb342
  { t: 80, r: 251, g: 140, b:   0 }, // #fb8c00
  { t: 95, r: 183, g:  28, b:  28 }, // #b71c1c
];

function tempToRGB(temp, minTemp = 20, maxTemp = 95) {
  const t = Math.max(minTemp, Math.min(maxTemp, temp));
  if (t <= STOPS[0].t) return { ...STOPS[0] }
  for (let i = 0; i < STOPS.length - 1; i++) {
    if (t <= STOPS[i + 1].t) {
      const s = STOPS[i], e = STOPS[i + 1];
      const f = (t - s.t) / (e.t - s.t);
      return {
        r: Math.round(s.r + (e.r - s.r) * f),
        g: Math.round(s.g + (e.g - s.g) * f),
        b: Math.round(s.b + (e.b - s.b) * f),
      }
    }
  }
  return { ...STOPS[STOPS.length - 1] }
}

function tempToColor(temp, minTemp = 20, maxTemp = 95, alpha = 1) {
  const { r, g, b } = tempToRGB(temp, minTemp, maxTemp);
  return alpha === 1 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${alpha})`
}

class PufferStateCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
  }

  setConfig(config) {
    if (!config.sensors || config.sensors.length < 1) {
      throw new Error('puffer-state-card: sensors array required')
    }
    this._config = { min_temp: 20, max_temp: 95, ...config };
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    this._update();
  }

  _render() {
    const { sensors } = this._config;
    // One label element per sensor, positioned absolutely inside the tank
    const labels = sensors.map((_, i) => `<div class="temp-label" id="label-${i}">–</div>`).join('');

    this.shadowRoot.innerHTML = `
      <style>
        :host { display: block; }
        .card-inner {
          padding: 12px 16px;
          display: flex;
          justify-content: center;
        }
        .tank {
          position: relative;
          width: 80px;
          height: 260px;
          border-radius: 40px / 40px;
          border: 2.5px solid rgba(0,0,0,0.30);
          overflow: hidden;
          box-shadow: inset 0 2px 8px rgba(0,0,0,0.18), 0 2px 6px rgba(0,0,0,0.12);
        }
        .tank-gradient {
          position: absolute;
          inset: 0;
          transition: background 0.6s;
        }
        .temp-label {
          position: absolute;
          left: 0;
          right: 0;
          transform: translateY(-50%);
          text-align: center;
          font-size: 13px;
          font-weight: 700;
          font-variant-numeric: tabular-nums;
          color: #fff;
          text-shadow:
            0 0 3px #000,
            -1px -1px 0 #000,
             1px -1px 0 #000,
            -1px  1px 0 #000,
             1px  1px 0 #000;
          pointer-events: none;
          transition: top 0.4s;
        }
      </style>
      <ha-card>
        <div class="card-inner">
          <div class="tank" id="tank">
            <div class="tank-gradient" id="gradient"></div>
            ${labels}
          </div>
        </div>
      </ha-card>`;
  }

  _update() {
    if (!this._hass || !this._config) return
    const { sensors, min_temp, max_temp } = this._config;

    const temps = sensors.map(id => {
      const s = this._hass.states[id];
      if (!s) return null
      const v = parseFloat(s.state);
      return isNaN(v) ? null : v
    });

    // Update gradient (sensor 0 = bottom, N-1 = top)
    const gradEl = this.shadowRoot.getElementById('gradient');
    if (gradEl && temps.length > 0) {
      const stops = temps.map((t, i) => {
        const pct = (i / Math.max(temps.length - 1, 1)) * 100;
        return `${t !== null ? tempToColor(t, min_temp, max_temp) : '#bbb'} ${pct.toFixed(1)}%`
      }).join(', ');
      gradEl.style.background = `linear-gradient(to top, ${stops})`;
    }

    // Position each label within the straight-walled section of the tank,
    // keeping them clear of the rounded caps (border-radius = 40px, height = 260px).
    const TANK_HEIGHT = 260;
    const TANK_RADIUS = 40;
    const usable = TANK_HEIGHT - 2 * TANK_RADIUS;

    temps.forEach((t, i) => {
      const label = this.shadowRoot.getElementById(`label-${i}`);
      if (!label) return
      const frac = i / Math.max(temps.length - 1, 1); // 0 = bottom, 1 = top
      // topPx: TANK_RADIUS at the top sensor, TANK_RADIUS+usable at the bottom sensor
      const topPx = TANK_RADIUS + (1 - frac) * usable;
      label.style.top = `${topPx.toFixed(1)}px`;
      label.textContent = t !== null ? `${t.toFixed(1)} °C` : '–';
    });
  }
}

customElements.define('puffer-state-card', PufferStateCard);

const HOURS_OPTIONS = [24, 48, 168];
const REFRESH_INTERVAL_MS = 15 * 60 * 1000;

class PufferHistoryCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
    this._hours = 24;
    this._data = null;
    this._loading = false;
  }

  setConfig(config) {
    if (!config.sensors || config.sensors.length < 1) {
      throw new Error('puffer-history-card: sensors array required')
    }
    this._config = { min_temp: 20, max_temp: 95, view: 'ribbons', ...config };
    this._render();
    if (this._hass) this._loadHistory();
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (first) this._loadHistory();
  }

  connectedCallback() {
    this._ro = new ResizeObserver(() => this._redraw());
    this._ro.observe(this);
    this._refreshTimer = setInterval(() => this._loadHistory(), REFRESH_INTERVAL_MS);
  }

  disconnectedCallback() {
    if (this._ro) { this._ro.disconnect(); this._ro = null; }
    if (this._refreshTimer) { clearInterval(this._refreshTimer); this._refreshTimer = null; }
  }

  _render() {
    const { view } = this._config;
    const buttons = HOURS_OPTIONS.map(h =>
      `<button class="btn${this._hours === h ? ' active' : ''}" data-hours="${h}">${h < 48 ? h + 'h' : h / 24 + 'd'}</button>`
    ).join('');

    const chartEl = view === 'heatmap'
      ? `<puffer-history-surface id="surface"></puffer-history-surface>`
      : `<canvas id="chart" height="300"></canvas>`;

    this.shadowRoot.innerHTML = `
      <style>
        :host { display: block; }
        .controls {
          display: flex;
          align-items: center;
          gap: 6px;
          padding: 10px 16px 4px;
        }
        .label {
          font-size: 12px;
          color: var(--secondary-text-color, #888);
          margin-right: 2px;
        }
        .btn {
          padding: 3px 11px;
          border: 1px solid var(--divider-color, #ccc);
          border-radius: 12px;
          background: transparent;
          font-size: 12px;
          color: var(--primary-text-color, #333);
          cursor: pointer;
        }
        .btn.active {
          background: var(--primary-color, #03a9f4);
          border-color: var(--primary-color, #03a9f4);
          color: #fff;
        }
        .expand-btn {
          margin-left: auto;
          padding: 2px 6px;
          border: 1px solid var(--divider-color, #ccc);
          border-radius: 12px;
          background: transparent;
          color: var(--secondary-text-color, #888);
          cursor: pointer;
          display: flex;
          align-items: center;
        }
        .expand-btn:hover { color: var(--primary-text-color, #333); }
        canvas { display: block; width: 100%; }
      </style>
      <ha-card>
        <div class="controls">
          <span class="label">History:</span>${buttons}
          <button class="expand-btn" id="expand-btn" title="Detailed view"><ha-icon icon="mdi:arrow-expand"></ha-icon></button>
        </div>
        ${chartEl}
      </ha-card>`;

    this.shadowRoot.querySelectorAll('.btn').forEach(btn => {
      btn.addEventListener('click', () => {
        this._hours = parseInt(btn.dataset.hours);
        this._render();
        if (this._hass) this._loadHistory();
      });
    });
    this.shadowRoot.getElementById('expand-btn').addEventListener('click', () => this._openDialog());

    if (view === 'heatmap') {
      const surface = this.shadowRoot.getElementById('surface');
      surface.setConfig(this._config);
      if (this._data) surface.setData(this._data, this._startTime, this._endTime, this._hours);
    }
  }

  _redraw() {
    if (!this._data) return
    if (this._config?.view === 'heatmap') {
      const surface = this.shadowRoot.getElementById('surface');
      if (surface) surface.setData(this._data, this._startTime, this._endTime, this._hours);
    } else {
      this._drawChart();
    }
  }

  async _loadHistory() {
    if (this._loading || !this._hass || !this._config) return
    this._loading = true;

    const { sensors } = this._config;
    const now = new Date();
    const start = new Date(now.getTime() - this._hours * 3600 * 1000);

    try {
      const result = await this._hass.callApi(
        'GET',
        `history/period/${start.toISOString()}` +
        `?filter_entity_id=${sensors.join(',')}` +
        `&end_time=${now.toISOString()}&minimal_response=true&no_attributes=true`
      );

      this._startTime = start.getTime();
      this._endTime   = now.getTime();
      this._data = {};

      sensors.forEach((entityId, i) => {
        this._data[entityId] = (result[i] || [])
          .filter(s => s.state !== 'unavailable' && s.state !== 'unknown')
          .map(s => ({ t: new Date(s.last_changed).getTime(), v: parseFloat(s.state) }))
          .filter(p => !isNaN(p.v));
      });

      this._redraw();
    } catch (e) {
      console.error('[puffer-history-card]', e);
    } finally {
      this._loading = false;
    }
  }

  _drawChart() {
    const canvas = this.shadowRoot.getElementById('chart');
    if (!canvas || !this._data) return

    const { sensors, min_temp, max_temp } = this._config;
    const N = sensors.length;

    const W = this.offsetWidth || 400;
    const H = 300;
    canvas.width  = W;
    canvas.height = H;

    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, W, H);
    const theme = getComputedStyle(this);
    const scaleTextColor = theme.getPropertyValue('--secondary-text-color').trim() || '#888';
    const scaleLineColor = theme.getPropertyValue('--divider-color').trim() || '#ccc';

    const PAD_L = 42;
    const PAD_R = 18;
    const PAD_T = 12;
    const PAD_B = 36;
    const DEPTH_X = 22;
    const DEPTH_Y = 11;
    const totalDX = (N - 1) * DEPTH_X;
    const totalDY = (N - 1) * DEPTH_Y;

    const chartW = W - PAD_L - PAD_R - totalDX;
    const chartH = H - PAD_T - PAD_B - totalDY;
    if (chartW < 20 || chartH < 20) return

    const tStart = this._startTime;
    const tEnd   = this._endTime;

    const toX = (t, z) => PAD_L + ((t - tStart) / (tEnd - tStart)) * chartW + z * DEPTH_X;
    const toY = (v, z) => PAD_T + totalDY + chartH - ((v - min_temp) / (max_temp - min_temp)) * chartH - z * DEPTH_Y;
    const floorY = z => PAD_T + totalDY + chartH - z * DEPTH_Y;

    const tempStep = chartH > 160 ? 10 : 20;
    ctx.strokeStyle = scaleLineColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(PAD_L, PAD_T + totalDY);
    ctx.lineTo(PAD_L, floorY(0));
    ctx.stroke();

    ctx.fillStyle = scaleTextColor;
    ctx.font = '10px sans-serif';
    ctx.textAlign = 'right';
    for (let t = Math.ceil(min_temp / tempStep) * tempStep; t <= max_temp; t += tempStep) {
      const frontY = toY(t, 0);
      const rearY = toY(t, N - 1);
      ctx.strokeStyle = scaleLineColor;
      ctx.beginPath();
      ctx.moveTo(toX(tStart, N - 1), rearY);
      ctx.lineTo(toX(tEnd, N - 1), rearY);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(PAD_L - 3, frontY);
      ctx.lineTo(PAD_L, frontY);
      ctx.stroke();
      ctx.fillText(`${t}°`, PAD_L - 5, frontY + 3);
    }

    const timeAxisY = floorY(0);
    ctx.strokeStyle = scaleLineColor;
    ctx.beginPath();
    ctx.moveTo(PAD_L, timeAxisY);
    ctx.lineTo(PAD_L + chartW, timeAxisY);
    ctx.stroke();
    const rearTimeAxisY = toY(max_temp, N - 1);
    for (let z = 1; z < N; z++) {
      ctx.beginPath();
      ctx.moveTo(toX(tStart, z), toY(max_temp, z));
      ctx.lineTo(toX(tStart, z), floorY(z));
      ctx.stroke();
    }
    for (let t = Math.ceil(min_temp / tempStep) * tempStep; t <= max_temp; t += tempStep) {
      ctx.beginPath();
      ctx.moveTo(toX(tStart, 0), toY(t, 0));
      ctx.lineTo(toX(tStart, N - 1), toY(t, N - 1));
      ctx.stroke();
    }

    const hourStep = this._hours <= 24 ? 4 : this._hours <= 48 ? 8 : 24;
    ctx.textAlign = 'center';
    ctx.fillStyle = scaleTextColor;
    const tickStart = new Date(tStart);
    tickStart.setMinutes(0, 0, 0);
    tickStart.setHours(tickStart.getHours() + hourStep);
    for (let d = new Date(tickStart); d.getTime() <= tEnd; d.setHours(d.getHours() + hourStep)) {
      const x = toX(d.getTime(), 0);
      const rearX = toX(d.getTime(), N - 1);
      ctx.strokeStyle = scaleLineColor;
      ctx.beginPath();
      ctx.moveTo(x, timeAxisY);
      ctx.lineTo(x, timeAxisY + 4);
      ctx.stroke();
      const lbl = this._hours <= 48
        ? d.getHours().toString().padStart(2, '0') + ':00'
        : `${d.getDate()}.${(d.getMonth() + 1).toString().padStart(2, '0')}.`;
      ctx.fillText(lbl, x, timeAxisY + 14);
      ctx.beginPath();
      ctx.moveTo(rearX, rearTimeAxisY);
      ctx.lineTo(rearX, floorY(N - 1));
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x, timeAxisY);
      ctx.lineTo(rearX, floorY(N - 1));
      ctx.stroke();
      ctx.fillText(lbl, rearX, rearTimeAxisY - 4);
    }

    for (let z = N - 1; z >= 0; z--) {
      const entityId = sensors[z];
      const samples = (this._data[entityId] || []).filter(p => p.t >= tStart && p.t <= tEnd);
      if (samples.length === 0) continue

      const lastSample = samples[samples.length - 1];
      const series = lastSample.t < tEnd
        ? [...samples, { t: tEnd, v: lastSample.v }]
        : samples;

      const avgTemp = series.reduce((s, p) => s + p.v, 0) / series.length;
      const { r, g, b } = tempToRGB(avgTemp, min_temp, max_temp);
      const edgeColor = `rgb(${Math.round(r * 0.65)},${Math.round(g * 0.65)},${Math.round(b * 0.65)})`;

      const xs = series.map(p => toX(p.t, z));
      const ys = series.map(p => toY(p.v, z));
      const fy = floorY(z);

      ctx.beginPath();
      ctx.moveTo(xs[0], fy);
      ctx.lineTo(xs[0], ys[0]);
      for (let i = 1; i < series.length; i++) ctx.lineTo(xs[i], ys[i]);
      ctx.lineTo(xs[xs.length - 1], fy);
      ctx.closePath();
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(xs[0], fy);
      ctx.lineTo(xs[xs.length - 1], fy);
      ctx.strokeStyle = edgeColor;
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(xs[0], fy);
      ctx.lineTo(xs[0], ys[0]);
      ctx.moveTo(xs[xs.length - 1], ys[ys.length - 1]);
      ctx.lineTo(xs[xs.length - 1], fy);
      ctx.stroke();

      const grad = ctx.createLinearGradient(xs[0], 0, xs[xs.length - 1], 0);
      series.forEach((p, i) => {
        const edge = tempToRGB(p.v, min_temp, max_temp);
        grad.addColorStop(
          i / (series.length - 1),
          `rgb(${Math.round(edge.r * 0.65)},${Math.round(edge.g * 0.65)},${Math.round(edge.b * 0.65)})`
        );
      });
      ctx.beginPath();
      ctx.moveTo(xs[0], ys[0]);
      for (let i = 1; i < series.length; i++) ctx.lineTo(xs[i], ys[i]);
      ctx.strokeStyle = grad;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }

  _openDialog() {
    if (!this._hass || !this._config) return

    const overlay = document.createElement('div');
    Object.assign(overlay.style, {
      position: 'fixed', inset: '0',
      background: 'rgba(0,0,0,0.5)',
      zIndex: '9999',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
    });

    const panel = document.createElement('div');
    Object.assign(panel.style, {
      background: 'var(--card-background-color, #1c1c1c)',
      color: 'var(--primary-text-color, #e0e0e0)',
      borderRadius: '12px',
      padding: '16px',
      width: 'min(960px, 95vw)',
      maxHeight: '85vh',
      overflow: 'auto',
      display: 'flex',
      flexDirection: 'column',
      gap: '10px',
    });

    // Header
    const header = document.createElement('div');
    Object.assign(header.style, { display: 'flex', justifyContent: 'space-between', alignItems: 'center' });
    const title = document.createElement('span');
    Object.assign(title.style, { fontSize: '1.1em', fontWeight: '600' });
    title.textContent = this._config.title || 'Puffer – Temperaturverlauf';
    const closeBtn = document.createElement('button');
    Object.assign(closeBtn.style, {
      background: 'none', border: 'none', cursor: 'pointer',
      color: 'var(--primary-text-color, #e0e0e0)', fontSize: '1.4em', lineHeight: '1',
    });
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', () => overlay.remove());
    header.appendChild(title);
    header.appendChild(closeBtn);

    // Date range controls
    const fmt = d => d.toISOString().slice(0, 10);
    const now = new Date();
    const defaultFrom = new Date(now.getTime() - 30 * 24 * 3600 * 1000);

    const controls = document.createElement('div');
    Object.assign(controls.style, { display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' });
    const inputStyle = [
      'background:var(--card-background-color,#1c1c1c)',
      'color:var(--primary-text-color,#e0e0e0)',
      'border:1px solid var(--divider-color,#555)',
      'border-radius:6px', 'padding:3px 8px', 'font-size:13px',
    ].join(';');
    const btnStyle = [
      'padding:3px 11px',
      'border:1px solid var(--divider-color,#555)',
      'border-radius:12px', 'background:transparent',
      'color:var(--primary-text-color,#e0e0e0)',
      'font-size:12px', 'cursor:pointer',
    ].join(';');
    controls.innerHTML = `
      <input type="date" id="dlg-from" value="${fmt(defaultFrom)}" style="${inputStyle}">
      <span>–</span>
      <input type="date" id="dlg-to"   value="${fmt(now)}"         style="${inputStyle}">
      <button id="dlg-load" style="${btnStyle}">Load</button>
      <button class="dlg-preset" data-days="7"   style="${btnStyle}">7d</button>
      <button class="dlg-preset" data-days="30"  style="${btnStyle}">30d</button>
      <button class="dlg-preset" data-days="90"  style="${btnStyle}">90d</button>
      <button class="dlg-preset" data-days="180" style="${btnStyle}">180d</button>`;

    // Surface renderer
    const surface = document.createElement('puffer-history-surface');
    surface.style.display = 'block';

    panel.appendChild(header);
    panel.appendChild(controls);
    panel.appendChild(surface);
    overlay.appendChild(panel);
    overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove(); });
    document.body.appendChild(overlay);

    surface.setConfig(this._config);

    const load = async (from, to) => {
      const { sensors } = this._config;
      try {
        const result = await this._hass.callWS({
          type: 'recorder/statistics_during_period',
          start_time: from.toISOString(),
          end_time:   to.toISOString(),
          period: 'hour',
          statistic_ids: sensors,
          types: ['mean'],
        });
        const data = {};
        sensors.forEach(id => {
          data[id] = (result[id] || [])
            .map(s => ({ t: new Date(s.start).getTime(), v: s.mean }))
            .filter(p => p.v !== null && !isNaN(p.v));
        });
        surface.setData(data, from.getTime(), to.getTime(), (to - from) / 3600000);
      } catch (e) {
        console.error('[puffer-history-card dialog]', e);
      }
    };

    controls.querySelector('#dlg-load').addEventListener('click', () => {
      const from = new Date(controls.querySelector('#dlg-from').value);
      const to   = new Date(controls.querySelector('#dlg-to').value);
      to.setHours(23, 59, 59, 999);
      load(from, to);
    });

    controls.querySelectorAll('.dlg-preset').forEach(btn => {
      btn.addEventListener('click', () => {
        const days = parseInt(btn.dataset.days);
        const to   = new Date();
        const from = new Date(to.getTime() - days * 24 * 3600 * 1000);
        controls.querySelector('#dlg-from').value = fmt(from);
        controls.querySelector('#dlg-to').value   = fmt(to);
        load(from, to);
      });
    });

    load(defaultFrom, now);
  }
}

customElements.define('puffer-history-card', PufferHistoryCard);

/**
 * Fill a convex quadrilateral with per-corner colors using bilinear interpolation.
 *
 * Corners must be provided in this order:
 *   tl (top-left), tr (top-right), br (bottom-right), bl (bottom-left)
 * Each corner: { x, y, r, g, b }  — rgb values in range 0–255.
 *
 * opts.highlightEdges  string[] — which edges to stroke: 'top'|'right'|'bottom'|'left'
 * opts.edgeWidth       number   — stroke width for highlighted edges (default 1.5)
 * opts.edgeDarken      number   — opacity of black overlay on edges, 0–1 (default 0.5)
 * opts.strips          number   — horizontal strips for interpolation (default 32)
 */
function fillQuad(ctx, tl, tr, br, bl, opts = {}) {
  const { highlightEdges = [], edgeWidth = 1.5, edgeDarken = 0.2, strips = 32 } = opts;

  for (let i = 0; i < strips; i++) {
    const t0 = i / strips;
    const t1 = (i + 1) / strips;

    // Interpolate along left edge (tl → bl)
    const lx0 = tl.x + (bl.x - tl.x) * t0, ly0 = tl.y + (bl.y - tl.y) * t0;
    const lr0 = tl.r + (bl.r - tl.r) * t0, lg0 = tl.g + (bl.g - tl.g) * t0, lb0 = tl.b + (bl.b - tl.b) * t0;

    const lx1 = tl.x + (bl.x - tl.x) * t1, ly1 = tl.y + (bl.y - tl.y) * t1;
    const lr1 = tl.r + (bl.r - tl.r) * t1, lg1 = tl.g + (bl.g - tl.g) * t1, lb1 = tl.b + (bl.b - tl.b) * t1;

    // Interpolate along right edge (tr → br)
    const rx0 = tr.x + (br.x - tr.x) * t0, ry0 = tr.y + (br.y - tr.y) * t0;
    const rr0 = tr.r + (br.r - tr.r) * t0, rg0 = tr.g + (br.g - tr.g) * t0, rb0 = tr.b + (br.b - tr.b) * t0;

    const rx1 = tr.x + (br.x - tr.x) * t1, ry1 = tr.y + (br.y - tr.y) * t1;
    const rr1 = tr.r + (br.r - tr.r) * t1, rg1 = tr.g + (br.g - tr.g) * t1, rb1 = tr.b + (br.b - tr.b) * t1;

    // Mid-strip colours for the gradient direction vector
    const lrm = (lr0 + lr1) / 2, lgm = (lg0 + lg1) / 2, lbm = (lb0 + lb1) / 2;
    const rrm = (rr0 + rr1) / 2, rgm = (rg0 + rg1) / 2, rbm = (rb0 + rb1) / 2;
    const lxm = (lx0 + lx1) / 2, lym = (ly0 + ly1) / 2;
    const rxm = (rx0 + rx1) / 2, rym = (ry0 + ry1) / 2;

    const gradient = ctx.createLinearGradient(lxm, lym, rxm, rym);
    gradient.addColorStop(0, `rgb(${Math.round(lrm)},${Math.round(lgm)},${Math.round(lbm)})`);
    gradient.addColorStop(1, `rgb(${Math.round(rrm)},${Math.round(rgm)},${Math.round(rbm)})`);

    ctx.beginPath();
    ctx.moveTo(lx0, ly0);
    ctx.lineTo(rx0, ry0);
    ctx.lineTo(rx1, ry1);
    ctx.lineTo(lx1, ly1);
    ctx.closePath();
    ctx.fillStyle = gradient;
    ctx.fill();
  }

  if (highlightEdges.length === 0) return

  const strokeEdge = (p1, p2) => {
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.strokeStyle = `rgba(0,0,0,${edgeDarken})`;
    ctx.lineWidth = edgeWidth;
    ctx.stroke();
  };

  for (const edge of highlightEdges) {
    if (edge === 'top')    strokeEdge(tl, tr);
    if (edge === 'right')  strokeEdge(tr, br);
    if (edge === 'bottom') strokeEdge(bl, br);
    if (edge === 'left')   strokeEdge(tl, bl);
  }
}

const HOUR_MS = 60 * 60 * 1000;

class PufferHistorySurface extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
    this._data = null;
    this._startTime = 0;
    this._endTime = 0;
    this._hours = 24;
  }

  setConfig(config) {
    this._config = { min_temp: 20, max_temp: 95, ...config };
    this.shadowRoot.innerHTML = `
      <style>
        :host { display: block; }
        canvas { display: block; width: 100%; }
      </style>
      <canvas id="chart" height="300"></canvas>`;
  }

  setData(data, startTime, endTime, hours) {
    this._data = data;
    this._startTime = startTime;
    this._endTime = endTime;
    this._hours = hours;
    this._drawChart();
  }

  connectedCallback() {
    this._ro = new ResizeObserver(() => this._drawChart());
    this._ro.observe(this);
  }

  disconnectedCallback() {
    if (this._ro) { this._ro.disconnect(); this._ro = null; }
  }

  _drawChart() {
    const canvas = this.shadowRoot.getElementById('chart');
    if (!canvas || !this._data) return

    const { sensors, min_temp, max_temp } = this._config;
    const width = this.offsetWidth || 400;
    const height = 300;
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, width, height);
    const theme = getComputedStyle(this);
    const scaleTextColor = theme.getPropertyValue('--secondary-text-color').trim() || '#888';
    const scaleLineColor = theme.getPropertyValue('--divider-color').trim() || '#ccc';

    const padLeft = 42;
    const padRight = 18;
    const padTop = 12;
    const padBottom = 36;
    const depthX = 18;
    const depthY = 18;
    const totalDepthX = Math.max(0, sensors.length - 1) * depthX;
    const totalDepthY = Math.max(0, sensors.length - 1) * depthY;
    const chartWidth = width - padLeft - padRight - totalDepthX;
    const chartHeight = height - padTop - padBottom - totalDepthY;
    if (chartWidth < 20 || chartHeight < 20) return

    const bucketHours = this._hours <= 24 ? 1 : this._hours <= 48 ? 2 : this._hours <= 168 ? 6 : 24;
    const bucketMs = bucketHours * HOUR_MS;
    const bucketCount = Math.ceil((this._endTime - this._startTime) / bucketMs);
    const bucketWidth = chartWidth / bucketCount;
    const hourStep = this._hours <= 24 ? 4 : this._hours <= 48 ? 8 : this._hours <= 168 ? 24
      : Math.ceil(this._hours / 15 / 24) * 24;
    const values = sensors.map(entityId => Array.from({ length: bucketCount }, (_, bucket) => {
      const bucketStart = this._startTime + bucket * bucketMs;
      const bucketEnd = Math.min(bucketStart + bucketMs, this._endTime);
      return this._timeWeightedMean(this._data[entityId], bucketStart, bucketEnd)
    }));
    const vertices = values.map(series => Array.from({ length: bucketCount + 1 }, (_, boundary) => {
      if (boundary === 0) return series[0]
      if (boundary === bucketCount) return series[bucketCount - 1]
      const before = series[boundary - 1];
      const after = series[boundary];
      return before === null || after === null ? null : (before + after) / 2
    }));
    const project = (x, z, value) => ({
      x: padLeft + x * bucketWidth + z * depthX,
      y: padTop + totalDepthY + chartHeight - ((value - min_temp) / (max_temp - min_temp)) * chartHeight - z * depthY,
    });
    const edgeColor = scaleLineColor;

    // Temperature axis at the front-left, with guides extending only along Z.
    const tempStep = chartHeight > 160 ? 10 : 20;
    const axisBottom = project(0, 0, min_temp);
    const axisTop = project(0, 0, max_temp);
    ctx.strokeStyle = scaleLineColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(axisBottom.x, axisBottom.y);
    ctx.lineTo(axisTop.x, axisTop.y);
    ctx.stroke();
    const rearLeftBottom = project(0, sensors.length - 1, min_temp);
    const rearLeftTop = project(0, sensors.length - 1, max_temp);
    ctx.beginPath();
    ctx.moveTo(rearLeftBottom.x, rearLeftBottom.y);
    ctx.lineTo(rearLeftTop.x, rearLeftTop.y);
    ctx.stroke();
    const rearEdgeBottom = project(bucketCount, sensors.length - 1, min_temp);
    const rearEdgeTop = project(bucketCount, sensors.length - 1, max_temp);
    ctx.beginPath();
    ctx.moveTo(rearEdgeBottom.x, rearEdgeBottom.y);
    ctx.lineTo(rearEdgeTop.x, rearEdgeTop.y);
    ctx.stroke();
    for (let sensor = 1; sensor < sensors.length - 1; sensor++) {
      const bottom = project(0, sensor, min_temp);
      const top = project(0, sensor, max_temp);
      ctx.beginPath();
      ctx.moveTo(bottom.x, bottom.y);
      ctx.lineTo(top.x, top.y);
      ctx.stroke();
    }
    for (let hour = hourStep; hour < this._hours; hour += hourStep) {
      const bucket = hour / bucketHours;
      const bottom = project(bucket, sensors.length - 1, min_temp);
      const top = project(bucket, sensors.length - 1, max_temp);
      ctx.beginPath();
      ctx.moveTo(bottom.x, bottom.y);
      ctx.lineTo(top.x, top.y);
      ctx.stroke();
    }
    ctx.fillStyle = scaleTextColor;
    ctx.font = '10px sans-serif';
    ctx.textAlign = 'right';
    for (let temperature = Math.ceil(min_temp / tempStep) * tempStep; temperature <= max_temp; temperature += tempStep) {
      const front = project(0, 0, temperature);
      const back = project(0, sensors.length - 1, temperature);
      ctx.strokeStyle = scaleLineColor;
      ctx.beginPath();
      ctx.moveTo(front.x, front.y);
      ctx.lineTo(back.x, back.y);
      ctx.stroke();
      const rearStart = project(0, sensors.length - 1, temperature);
      const rearEnd = project(bucketCount, sensors.length - 1, temperature);
      ctx.beginPath();
      ctx.moveTo(rearStart.x, rearStart.y);
      ctx.lineTo(rearEnd.x, rearEnd.y);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(front.x - 3, front.y);
      ctx.lineTo(front.x, front.y);
      ctx.stroke();
      ctx.fillText(`${temperature}°`, front.x - 5, front.y + 3);
    }
    // ── Colored surface (back to front) ──────────────────────────────────────
    const hourStepBuckets = Math.round(hourStep / bucketHours);

    for (let sensor = sensors.length - 2; sensor >= 0; sensor--) {
      const isFirstBand = sensor === 0;
      const isLastBand  = sensor === sensors.length - 2;

      // Right side face at x=bucketCount
      const frontValue = vertices[sensor][bucketCount];
      const backValue  = vertices[sensor + 1][bucketCount];
      if (frontValue !== null && backValue !== null) {
        const frontTop  = project(bucketCount, sensor,     frontValue);
        const backTop   = project(bucketCount, sensor + 1, backValue);
        const backBase  = project(bucketCount, sensor + 1, min_temp);
        const frontBase = project(bucketCount, sensor,     min_temp);
        const cf = tempToRGB(frontValue, min_temp, max_temp);
        const cb = tempToRGB(backValue,  min_temp, max_temp);
        const sideEdges = ['top', 'left'];
        if (isFirstBand) sideEdges.push('bottom');
        if (isLastBand)  sideEdges.push('right');
        fillQuad(ctx,
          { ...frontTop,  ...cf },
          { ...backTop,   ...cb },
          { ...backBase,  ...cb },
          { ...frontBase, ...cf },
          { strips: 4, highlightEdges: sideEdges, edgeWidth: 2 }
        );
      }

      // Top surface cells
      for (let bucket = 0; bucket < bucketCount; bucket++) {
        const leftFrontValue  = vertices[sensor][bucket];
        const rightFrontValue = vertices[sensor][bucket + 1];
        const leftBackValue   = vertices[sensor + 1][bucket];
        const rightBackValue  = vertices[sensor + 1][bucket + 1];
        if ([leftFrontValue, rightFrontValue, leftBackValue, rightBackValue].includes(null)) continue
        const leftFront  = project(bucket,     sensor,     leftFrontValue);
        const rightFront = project(bucket + 1, sensor,     rightFrontValue);
        const rightBack  = project(bucket + 1, sensor + 1, rightBackValue);
        const leftBack   = project(bucket,     sensor + 1, leftBackValue);
        const surfaceEdges = ['top'];
        if (isLastBand)                                    surfaceEdges.push('bottom');
        if (bucket > 0 && bucket % hourStepBuckets === 0) surfaceEdges.push('left');
        fillQuad(ctx,
          { ...leftFront,  ...tempToRGB(leftFrontValue,  min_temp, max_temp) },
          { ...rightFront, ...tempToRGB(rightFrontValue, min_temp, max_temp) },
          { ...rightBack,  ...tempToRGB(rightBackValue,  min_temp, max_temp) },
          { ...leftBack,   ...tempToRGB(leftBackValue,   min_temp, max_temp) },
          { strips: 8, highlightEdges: surfaceEdges, edgeWidth: 2 }
        );
      }
    }

    // Front face (z=0 vertical wall) — drawn last so it occludes back elements.
    for (let bucket = 0; bucket < bucketCount; bucket++) {
      const leftValue  = vertices[0][bucket];
      const rightValue = vertices[0][bucket + 1];
      if (leftValue === null || rightValue === null) continue
      const leftTop   = project(bucket,     0, leftValue);
      const rightTop  = project(bucket + 1, 0, rightValue);
      const rightBase = project(bucket + 1, 0, min_temp);
      const leftBase  = project(bucket,     0, min_temp);
      const cl = tempToRGB(leftValue,  min_temp, max_temp);
      const cr = tempToRGB(rightValue, min_temp, max_temp);
      const frontEdges = ['top', 'bottom'];
      if (bucket % hourStepBuckets === 0) frontEdges.push('left');
      if (bucket === bucketCount - 1)     frontEdges.push('right');
      fillQuad(ctx,
        { ...leftTop,   ...cl },
        { ...rightTop,  ...cr },
        { ...rightBase, ...cr },
        { ...leftBase,  ...cl },
        { strips: 8, highlightEdges: frontEdges, edgeWidth: 2 }
      );
    }

    // Left face connecting sensors at x=0 (scale color, not temperature color).
    ctx.lineWidth = 1;
    ctx.strokeStyle = edgeColor;
    ctx.beginPath();
    for (let sensor = 0; sensor < sensors.length; sensor++) {
      const value = vertices[sensor][0];
      if (value === null) continue
      const point = project(0, sensor, value);
      if (sensor === 0 || vertices[sensor - 1][0] === null) ctx.moveTo(point.x, point.y);
      else ctx.lineTo(point.x, point.y);
    }
    ctx.stroke();

    // Time labels.
    ctx.fillStyle = scaleTextColor;
    ctx.font = '10px sans-serif';
    ctx.textAlign = 'center';
    for (let hour = hourStep; hour < this._hours; hour += hourStep) {
      const x = padLeft + (hour / this._hours) * chartWidth;
      const time = new Date(this._startTime + hour * HOUR_MS);
      const label = this._hours <= 48
        ? `${time.getHours().toString().padStart(2, '0')}:00`
        : `${time.getDate()}.${(time.getMonth() + 1).toString().padStart(2, '0')}.`;
      ctx.fillText(label, x, padTop + totalDepthY + chartHeight + 14);
      const rearTop = project(hour / bucketHours, sensors.length - 1, max_temp);
      ctx.fillText(label, rearTop.x, rearTop.y - 4);
    }
  }

  _timeWeightedMean(series, start, end) {
    if (series.length === 0) return null
    let current = null;
    let currentTime = start;
    let total = 0;
    let duration = 0;

    for (const point of series) {
      if (point.t <= start) current = point.v;
      else if (point.t < end) {
        if (current !== null) {
          total += current * (point.t - currentTime);
          duration += point.t - currentTime;
        }
        current = point.v;
        currentTime = point.t;
      }
    }
    if (current !== null) {
      total += current * (end - currentTime);
      duration += end - currentTime;
    }
    return duration > 0 ? total / duration : null
  }
}

customElements.define('puffer-history-surface', PufferHistorySurface);

console.info(
  '%c HOME-ASSISTANT-CARDS %c puffer-card loaded',
  'background:#0d47a1;color:#fff;padding:2px 6px;border-radius:3px 0 0 3px',
  'background:#1565c0;color:#fff;padding:2px 6px;border-radius:0 3px 3px 0'
);
