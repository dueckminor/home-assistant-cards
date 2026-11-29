import { tempToRGB } from './temperature-color.js'
import { fillQuad } from './canvas-quad.js'

const HOUR_MS = 3600000

class PufferHistoryHeatmap extends HTMLElement {
  constructor() {
    super()
    this.attachShadow({ mode: 'open' })
    this._data = null
    this._startTime = 0
    this._endTime = 0
    this._hours = 24
  }

  setConfig(config) {
    if (!config.sensors || config.sensors.length < 2) throw new Error('at least 2 sensors required')
    this._config = { min_temp: 20, max_temp: 95, ...config }
    this.shadowRoot.innerHTML = `
      <style>
        :host { display: block; }
        canvas { display: block; width: 100%; }
      </style>
      <canvas id="chart" height="300"></canvas>`
  }

  setData(data, startTime, endTime, hours) {
    this._data = data
    this._startTime = startTime
    this._endTime = endTime
    this._hours = hours
    this._drawChart()
  }

  connectedCallback() {
    this._ro = new ResizeObserver(() => this._drawChart())
    this._ro.observe(this)
  }

  disconnectedCallback() {
    if (this._ro) { this._ro.disconnect(); this._ro = null }
  }

  _drawChart() {
    const canvas = this.shadowRoot.getElementById('chart')
    if (!canvas || !this._data) return

    const { sensors, min_temp, max_temp } = this._config
    const N = sensors.length

    const W = this.offsetWidth || 400
    const H = 300
    canvas.width = W
    canvas.height = H

    const ctx = canvas.getContext('2d')
    ctx.clearRect(0, 0, W, H)
    const theme = getComputedStyle(this)
    const scaleTextColor = theme.getPropertyValue('--secondary-text-color').trim() || '#888'
    const scaleLineColor = theme.getPropertyValue('--divider-color').trim() || '#ccc'

    const PAD_L = 50
    const PAD_R = 48
    const PAD_T = 12
    const PAD_B = 36

    const chartW = W - PAD_L - PAD_R
    const chartH = H - PAD_T - PAD_B
    if (chartW < 20 || chartH < 20) return

    const bucketHours = this._hours <= 24 ? 1 : this._hours <= 48 ? 2 : this._hours <= 168 ? 6 : 24
    const bucketMs = bucketHours * HOUR_MS
    const bucketCount = Math.ceil((this._endTime - this._startTime) / bucketMs)

    const values = sensors.map(entityId => Array.from({ length: bucketCount }, (_, bucket) => {
      const bucketStart = this._startTime + bucket * bucketMs
      const bucketEnd = Math.min(bucketStart + bucketMs, this._endTime)
      return this._timeWeightedMean(this._data[entityId], bucketStart, bucketEnd)
    }))

    const vertices = values.map(series => Array.from({ length: bucketCount + 1 }, (_, b) => {
      if (b === 0) return series[0]
      if (b === bucketCount) return series[bucketCount - 1]
      const a = series[b - 1], c = series[b]
      return a === null || c === null ? null : (a + c) / 2
    }))

    // sensor 0 at bottom of chart, sensor N-1 at top
    const sensorY = s => PAD_T + chartH * (1 - s / (N - 1))
    const bucketX = b => PAD_L + (b / bucketCount) * chartW

    for (let s = 0; s < N - 1; s++) {
      for (let b = 0; b < bucketCount; b++) {
        const vBL = vertices[s][b],     vBR = vertices[s][b + 1]
        const vTL = vertices[s + 1][b], vTR = vertices[s + 1][b + 1]
        if (vBL === null || vBR === null || vTL === null || vTR === null) continue

        fillQuad(ctx,
          { x: bucketX(b),     y: sensorY(s + 1), ...tempToRGB(vTL, min_temp, max_temp) },
          { x: bucketX(b + 1), y: sensorY(s + 1), ...tempToRGB(vTR, min_temp, max_temp) },
          { x: bucketX(b + 1), y: sensorY(s),     ...tempToRGB(vBR, min_temp, max_temp) },
          { x: bucketX(b),     y: sensorY(s),     ...tempToRGB(vBL, min_temp, max_temp) },
          { strips: 8 }
        )
      }
    }

    // Sensor separator lines and labels
    ctx.font = '10px sans-serif'
    for (let s = 0; s < N; s++) {
      const y = sensorY(s)
      ctx.strokeStyle = scaleLineColor
      ctx.lineWidth = 0.5
      ctx.setLineDash([2, 3])
      ctx.beginPath()
      ctx.moveTo(PAD_L, y)
      ctx.lineTo(PAD_L + chartW, y)
      ctx.stroke()
      ctx.setLineDash([])
      ctx.textAlign = 'right'
      ctx.fillStyle = scaleTextColor
      const label = (this._config.sensor_labels || [])[s] || sensors[s].split('.').pop()
      ctx.fillText(label, PAD_L - 5, y + 3)
    }

    ctx.strokeStyle = scaleLineColor
    ctx.lineWidth = 1
    ctx.strokeRect(PAD_L, PAD_T, chartW, chartH)

    // Time axis
    const hourStep = this._hours <= 24 ? 4 : this._hours <= 48 ? 8 : 24
    const timeAxisY = PAD_T + chartH
    ctx.textAlign = 'center'
    ctx.fillStyle = scaleTextColor
    const tickStart = new Date(this._startTime)
    tickStart.setMinutes(0, 0, 0)
    tickStart.setHours(tickStart.getHours() + hourStep)
    for (let d = new Date(tickStart); d.getTime() <= this._endTime; d.setHours(d.getHours() + hourStep)) {
      const x = PAD_L + ((d.getTime() - this._startTime) / (this._endTime - this._startTime)) * chartW
      ctx.strokeStyle = scaleLineColor
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(x, timeAxisY)
      ctx.lineTo(x, timeAxisY + 4)
      ctx.stroke()
      const lbl = this._hours <= 48
        ? d.getHours().toString().padStart(2, '0') + ':00'
        : `${d.getDate()}.${(d.getMonth() + 1).toString().padStart(2, '0')}.`
      ctx.fillText(lbl, x, timeAxisY + 14)
    }

    // Temperature color scale
    const scaleX = PAD_L + chartW + 8
    const scaleBarW = 10
    const colorGrad = ctx.createLinearGradient(0, PAD_T, 0, PAD_T + chartH)
    for (let i = 0; i <= 20; i++) {
      const pos = i / 20
      const temp = max_temp + pos * (min_temp - max_temp)
      const { r, g, b } = tempToRGB(temp, min_temp, max_temp)
      colorGrad.addColorStop(pos, `rgb(${r},${g},${b})`)
    }
    ctx.fillStyle = colorGrad
    ctx.fillRect(scaleX, PAD_T, scaleBarW, chartH)
    ctx.strokeStyle = scaleLineColor
    ctx.lineWidth = 0.5
    ctx.strokeRect(scaleX, PAD_T, scaleBarW, chartH)

    const tempStep = chartH > 160 ? 10 : 20
    ctx.textAlign = 'left'
    ctx.fillStyle = scaleTextColor
    for (let temp = Math.ceil(min_temp / tempStep) * tempStep; temp <= max_temp; temp += tempStep) {
      const y = PAD_T + chartH * (1 - (temp - min_temp) / (max_temp - min_temp))
      ctx.strokeStyle = scaleLineColor
      ctx.lineWidth = 0.5
      ctx.beginPath()
      ctx.moveTo(scaleX + scaleBarW, y)
      ctx.lineTo(scaleX + scaleBarW + 3, y)
      ctx.stroke()
      ctx.fillText(`${temp}°`, scaleX + scaleBarW + 5, y + 3)
    }
  }

  _timeWeightedMean(series, start, end) {
    if (!series || series.length === 0) return null
    let current = null, currentTime = start, total = 0, duration = 0
    for (const point of series) {
      if (point.t <= start) {
        current = point.v
      } else if (point.t < end) {
        if (current !== null) {
          total += current * (point.t - currentTime)
          duration += point.t - currentTime
        }
        current = point.v
        currentTime = point.t
      }
    }
    if (current !== null) {
      total += current * (end - currentTime)
      duration += end - currentTime
    }
    return duration > 0 ? total / duration : null
  }
}

customElements.define('puffer-history-heatmap', PufferHistoryHeatmap)
