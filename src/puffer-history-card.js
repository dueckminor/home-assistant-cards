import { tempToRGB } from './temperature-color.js'

const HOURS_OPTIONS = [24, 48, 168]
const REFRESH_INTERVAL_MS = 15 * 60 * 1000

class PufferHistoryCard extends HTMLElement {
  constructor() {
    super()
    this.attachShadow({ mode: 'open' })
    this._hours = 24
    this._data = null
    this._loading = false
  }

  setConfig(config) {
    if (!config.sensors || config.sensors.length < 1) {
      throw new Error('puffer-history-card: sensors array required')
    }
    this._config = { min_temp: 20, max_temp: 95, view: 'ribbons', ...config }
    this._render()
    if (this._hass) this._loadHistory()
  }

  set hass(hass) {
    const first = !this._hass
    this._hass = hass
    if (first) this._loadHistory()
  }

  connectedCallback() {
    this._ro = new ResizeObserver(() => this._redraw())
    this._ro.observe(this)
    this._refreshTimer = setInterval(() => this._loadHistory(), REFRESH_INTERVAL_MS)
  }

  disconnectedCallback() {
    if (this._ro) { this._ro.disconnect(); this._ro = null }
    if (this._refreshTimer) { clearInterval(this._refreshTimer); this._refreshTimer = null }
  }

  _render() {
    const { view } = this._config
    const buttons = HOURS_OPTIONS.map(h =>
      `<button class="btn${this._hours === h ? ' active' : ''}" data-hours="${h}">${h < 48 ? h + 'h' : h / 24 + 'd'}</button>`
    ).join('')

    const chartEl = view === 'heatmap'
      ? `<puffer-history-surface id="surface"></puffer-history-surface>`
      : `<canvas id="chart" height="300"></canvas>`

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
      </ha-card>`

    this.shadowRoot.querySelectorAll('.btn').forEach(btn => {
      btn.addEventListener('click', () => {
        this._hours = parseInt(btn.dataset.hours)
        this._render()
        if (this._hass) this._loadHistory()
      })
    })
    this.shadowRoot.getElementById('expand-btn').addEventListener('click', () => this._openDialog())

    if (view === 'heatmap') {
      const surface = this.shadowRoot.getElementById('surface')
      surface.setConfig(this._config)
      if (this._data) surface.setData(this._data, this._startTime, this._endTime, this._hours)
    }
  }

  _redraw() {
    if (!this._data) return
    if (this._config?.view === 'heatmap') {
      const surface = this.shadowRoot.getElementById('surface')
      if (surface) surface.setData(this._data, this._startTime, this._endTime, this._hours)
    } else {
      this._drawChart()
    }
  }

  async _loadHistory() {
    if (this._loading || !this._hass || !this._config) return
    this._loading = true

    const { sensors } = this._config
    const now = new Date()
    const start = new Date(now.getTime() - this._hours * 3600 * 1000)

    try {
      const result = await this._hass.callApi(
        'GET',
        `history/period/${start.toISOString()}` +
        `?filter_entity_id=${sensors.join(',')}` +
        `&end_time=${now.toISOString()}&minimal_response=true&no_attributes=true`
      )

      this._startTime = start.getTime()
      this._endTime   = now.getTime()
      this._data = {}

      sensors.forEach((entityId, i) => {
        this._data[entityId] = (result[i] || [])
          .filter(s => s.state !== 'unavailable' && s.state !== 'unknown')
          .map(s => ({ t: new Date(s.last_changed).getTime(), v: parseFloat(s.state) }))
          .filter(p => !isNaN(p.v))
      })

      this._redraw()
    } catch (e) {
      console.error('[puffer-history-card]', e)
    } finally {
      this._loading = false
    }
  }

  _drawChart() {
    const canvas = this.shadowRoot.getElementById('chart')
    if (!canvas || !this._data) return

    const { sensors, min_temp, max_temp } = this._config
    const N = sensors.length

    const W = this.offsetWidth || 400
    const H = 300
    canvas.width  = W
    canvas.height = H

    const ctx = canvas.getContext('2d')
    ctx.clearRect(0, 0, W, H)
    const theme = getComputedStyle(this)
    const scaleTextColor = theme.getPropertyValue('--secondary-text-color').trim() || '#888'
    const scaleLineColor = theme.getPropertyValue('--divider-color').trim() || '#ccc'

    const PAD_L = 42
    const PAD_R = 18
    const PAD_T = 12
    const PAD_B = 36
    const DEPTH_X = 22
    const DEPTH_Y = 11
    const totalDX = (N - 1) * DEPTH_X
    const totalDY = (N - 1) * DEPTH_Y

    const chartW = W - PAD_L - PAD_R - totalDX
    const chartH = H - PAD_T - PAD_B - totalDY
    if (chartW < 20 || chartH < 20) return

    const tStart = this._startTime
    const tEnd   = this._endTime

    const toX = (t, z) => PAD_L + ((t - tStart) / (tEnd - tStart)) * chartW + z * DEPTH_X
    const toY = (v, z) => PAD_T + totalDY + chartH - ((v - min_temp) / (max_temp - min_temp)) * chartH - z * DEPTH_Y
    const floorY = z => PAD_T + totalDY + chartH - z * DEPTH_Y

    const tempStep = chartH > 160 ? 10 : 20
    ctx.strokeStyle = scaleLineColor
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(PAD_L, PAD_T + totalDY)
    ctx.lineTo(PAD_L, floorY(0))
    ctx.stroke()

    ctx.fillStyle = scaleTextColor
    ctx.font = '10px sans-serif'
    ctx.textAlign = 'right'
    for (let t = Math.ceil(min_temp / tempStep) * tempStep; t <= max_temp; t += tempStep) {
      const frontY = toY(t, 0)
      const rearY = toY(t, N - 1)
      ctx.strokeStyle = scaleLineColor
      ctx.beginPath()
      ctx.moveTo(toX(tStart, N - 1), rearY)
      ctx.lineTo(toX(tEnd, N - 1), rearY)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(PAD_L - 3, frontY)
      ctx.lineTo(PAD_L, frontY)
      ctx.stroke()
      ctx.fillText(`${t}°`, PAD_L - 5, frontY + 3)
    }

    const timeAxisY = floorY(0)
    ctx.strokeStyle = scaleLineColor
    ctx.beginPath()
    ctx.moveTo(PAD_L, timeAxisY)
    ctx.lineTo(PAD_L + chartW, timeAxisY)
    ctx.stroke()
    const rearTimeAxisY = toY(max_temp, N - 1)
    for (let z = 1; z < N; z++) {
      ctx.beginPath()
      ctx.moveTo(toX(tStart, z), toY(max_temp, z))
      ctx.lineTo(toX(tStart, z), floorY(z))
      ctx.stroke()
    }
    for (let t = Math.ceil(min_temp / tempStep) * tempStep; t <= max_temp; t += tempStep) {
      ctx.beginPath()
      ctx.moveTo(toX(tStart, 0), toY(t, 0))
      ctx.lineTo(toX(tStart, N - 1), toY(t, N - 1))
      ctx.stroke()
    }

    const hourStep = this._hours <= 24 ? 4 : this._hours <= 48 ? 8 : 24
    ctx.textAlign = 'center'
    ctx.fillStyle = scaleTextColor
    const tickStart = new Date(tStart)
    tickStart.setMinutes(0, 0, 0)
    tickStart.setHours(tickStart.getHours() + hourStep)
    for (let d = new Date(tickStart); d.getTime() <= tEnd; d.setHours(d.getHours() + hourStep)) {
      const x = toX(d.getTime(), 0)
      const rearX = toX(d.getTime(), N - 1)
      ctx.strokeStyle = scaleLineColor
      ctx.beginPath()
      ctx.moveTo(x, timeAxisY)
      ctx.lineTo(x, timeAxisY + 4)
      ctx.stroke()
      const lbl = this._hours <= 48
        ? d.getHours().toString().padStart(2, '0') + ':00'
        : `${d.getDate()}.${(d.getMonth() + 1).toString().padStart(2, '0')}.`
      ctx.fillText(lbl, x, timeAxisY + 14)
      ctx.beginPath()
      ctx.moveTo(rearX, rearTimeAxisY)
      ctx.lineTo(rearX, floorY(N - 1))
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(x, timeAxisY)
      ctx.lineTo(rearX, floorY(N - 1))
      ctx.stroke()
      ctx.fillText(lbl, rearX, rearTimeAxisY - 4)
    }

    for (let z = N - 1; z >= 0; z--) {
      const entityId = sensors[z]
      const samples = (this._data[entityId] || []).filter(p => p.t >= tStart && p.t <= tEnd)
      if (samples.length === 0) continue

      const lastSample = samples[samples.length - 1]
      const series = lastSample.t < tEnd
        ? [...samples, { t: tEnd, v: lastSample.v }]
        : samples

      const avgTemp = series.reduce((s, p) => s + p.v, 0) / series.length
      const { r, g, b } = tempToRGB(avgTemp, min_temp, max_temp)
      const edgeColor = `rgb(${Math.round(r * 0.65)},${Math.round(g * 0.65)},${Math.round(b * 0.65)})`

      const xs = series.map(p => toX(p.t, z))
      const ys = series.map(p => toY(p.v, z))
      const fy = floorY(z)

      ctx.beginPath()
      ctx.moveTo(xs[0], fy)
      ctx.lineTo(xs[0], ys[0])
      for (let i = 1; i < series.length; i++) ctx.lineTo(xs[i], ys[i])
      ctx.lineTo(xs[xs.length - 1], fy)
      ctx.closePath()
      ctx.fillStyle = `rgb(${r},${g},${b})`
      ctx.fill()

      ctx.beginPath()
      ctx.moveTo(xs[0], fy)
      ctx.lineTo(xs[xs.length - 1], fy)
      ctx.strokeStyle = edgeColor
      ctx.lineWidth = 1
      ctx.stroke()

      ctx.beginPath()
      ctx.moveTo(xs[0], fy)
      ctx.lineTo(xs[0], ys[0])
      ctx.moveTo(xs[xs.length - 1], ys[ys.length - 1])
      ctx.lineTo(xs[xs.length - 1], fy)
      ctx.stroke()

      const grad = ctx.createLinearGradient(xs[0], 0, xs[xs.length - 1], 0)
      series.forEach((p, i) => {
        const edge = tempToRGB(p.v, min_temp, max_temp)
        grad.addColorStop(
          i / (series.length - 1),
          `rgb(${Math.round(edge.r * 0.65)},${Math.round(edge.g * 0.65)},${Math.round(edge.b * 0.65)})`
        )
      })
      ctx.beginPath()
      ctx.moveTo(xs[0], ys[0])
      for (let i = 1; i < series.length; i++) ctx.lineTo(xs[i], ys[i])
      ctx.strokeStyle = grad
      ctx.lineWidth = 2
      ctx.stroke()
    }
  }

  _openDialog() {
    if (!this._hass || !this._config) return

    const overlay = document.createElement('div')
    Object.assign(overlay.style, {
      position: 'fixed', inset: '0',
      background: 'rgba(0,0,0,0.5)',
      zIndex: '9999',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
    })

    const panel = document.createElement('div')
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
    })

    // Header
    const header = document.createElement('div')
    Object.assign(header.style, { display: 'flex', justifyContent: 'space-between', alignItems: 'center' })
    const title = document.createElement('span')
    Object.assign(title.style, { fontSize: '1.1em', fontWeight: '600' })
    title.textContent = this._config.title || 'Puffer – Temperaturverlauf'
    const closeBtn = document.createElement('button')
    Object.assign(closeBtn.style, {
      background: 'none', border: 'none', cursor: 'pointer',
      color: 'var(--primary-text-color, #e0e0e0)', fontSize: '1.4em', lineHeight: '1',
    })
    closeBtn.textContent = '×'
    closeBtn.addEventListener('click', () => overlay.remove())
    header.appendChild(title)
    header.appendChild(closeBtn)

    // Date range controls
    const fmt = d => d.toISOString().slice(0, 10)
    const now = new Date()
    const defaultFrom = new Date(now.getTime() - 30 * 24 * 3600 * 1000)

    const controls = document.createElement('div')
    Object.assign(controls.style, { display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' })
    const inputStyle = [
      'background:var(--card-background-color,#1c1c1c)',
      'color:var(--primary-text-color,#e0e0e0)',
      'border:1px solid var(--divider-color,#555)',
      'border-radius:6px', 'padding:3px 8px', 'font-size:13px',
    ].join(';')
    const btnStyle = [
      'padding:3px 11px',
      'border:1px solid var(--divider-color,#555)',
      'border-radius:12px', 'background:transparent',
      'color:var(--primary-text-color,#e0e0e0)',
      'font-size:12px', 'cursor:pointer',
    ].join(';')
    controls.innerHTML = `
      <input type="date" id="dlg-from" value="${fmt(defaultFrom)}" style="${inputStyle}">
      <span>–</span>
      <input type="date" id="dlg-to"   value="${fmt(now)}"         style="${inputStyle}">
      <button id="dlg-load" style="${btnStyle}">Load</button>
      <button class="dlg-preset" data-days="7"   style="${btnStyle}">7d</button>
      <button class="dlg-preset" data-days="30"  style="${btnStyle}">30d</button>
      <button class="dlg-preset" data-days="90"  style="${btnStyle}">90d</button>
      <button class="dlg-preset" data-days="180" style="${btnStyle}">180d</button>`

    // Surface renderer
    const surface = document.createElement('puffer-history-surface')
    surface.style.display = 'block'

    panel.appendChild(header)
    panel.appendChild(controls)
    panel.appendChild(surface)
    overlay.appendChild(panel)
    overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove() })
    document.body.appendChild(overlay)

    surface.setConfig(this._config)

    const load = async (from, to) => {
      const { sensors } = this._config
      try {
        const result = await this._hass.callWS({
          type: 'recorder/statistics_during_period',
          start_time: from.toISOString(),
          end_time:   to.toISOString(),
          period: 'hour',
          statistic_ids: sensors,
          types: ['mean'],
        })
        const data = {}
        sensors.forEach(id => {
          data[id] = (result[id] || [])
            .map(s => ({ t: new Date(s.start).getTime(), v: s.mean }))
            .filter(p => p.v !== null && !isNaN(p.v))
        })
        surface.setData(data, from.getTime(), to.getTime(), (to - from) / 3600000)
      } catch (e) {
        console.error('[puffer-history-card dialog]', e)
      }
    }

    controls.querySelector('#dlg-load').addEventListener('click', () => {
      const from = new Date(controls.querySelector('#dlg-from').value)
      const to   = new Date(controls.querySelector('#dlg-to').value)
      to.setHours(23, 59, 59, 999)
      load(from, to)
    })

    controls.querySelectorAll('.dlg-preset').forEach(btn => {
      btn.addEventListener('click', () => {
        const days = parseInt(btn.dataset.days)
        const to   = new Date()
        const from = new Date(to.getTime() - days * 24 * 3600 * 1000)
        controls.querySelector('#dlg-from').value = fmt(from)
        controls.querySelector('#dlg-to').value   = fmt(to)
        load(from, to)
      })
    })

    load(defaultFrom, now)
  }
}

customElements.define('puffer-history-card', PufferHistoryCard)
