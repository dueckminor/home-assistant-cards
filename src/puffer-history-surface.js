import { tempToRGB } from './temperature-color.js'
import { fillQuad } from './canvas-quad.js'

const HOUR_MS = 60 * 60 * 1000

class PufferHistorySurface extends HTMLElement {
  constructor() {
    super()
    this.attachShadow({ mode: 'open' })
    this._data = null
    this._startTime = 0
    this._endTime = 0
    this._hours = 24
  }

  setConfig(config) {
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
    const width = this.offsetWidth || 400
    const height = 300
    canvas.width = width
    canvas.height = height

    const ctx = canvas.getContext('2d')
    ctx.clearRect(0, 0, width, height)
    const theme = getComputedStyle(this)
    const scaleTextColor = theme.getPropertyValue('--secondary-text-color').trim() || '#888'
    const scaleLineColor = theme.getPropertyValue('--divider-color').trim() || '#ccc'

    const padLeft = 42
    const padRight = 18
    const padTop = 12
    const padBottom = 36
    const depthX = 18
    const depthY = 18
    const totalDepthX = Math.max(0, sensors.length - 1) * depthX
    const totalDepthY = Math.max(0, sensors.length - 1) * depthY
    const chartWidth = width - padLeft - padRight - totalDepthX
    const chartHeight = height - padTop - padBottom - totalDepthY
    if (chartWidth < 20 || chartHeight < 20) return

    const bucketHours = this._hours <= 24 ? 1 : this._hours <= 48 ? 2 : this._hours <= 168 ? 6 : 24
    const bucketMs = bucketHours * HOUR_MS
    const bucketCount = Math.ceil((this._endTime - this._startTime) / bucketMs)
    const bucketWidth = chartWidth / bucketCount
    const hourStep = this._hours <= 24 ? 4 : this._hours <= 48 ? 8 : this._hours <= 168 ? 24
      : Math.ceil(this._hours / 15 / 24) * 24
    const values = sensors.map(entityId => Array.from({ length: bucketCount }, (_, bucket) => {
      const bucketStart = this._startTime + bucket * bucketMs
      const bucketEnd = Math.min(bucketStart + bucketMs, this._endTime)
      return this._timeWeightedMean(this._data[entityId], bucketStart, bucketEnd)
    }))
    const vertices = values.map(series => Array.from({ length: bucketCount + 1 }, (_, boundary) => {
      if (boundary === 0) return series[0]
      if (boundary === bucketCount) return series[bucketCount - 1]
      const before = series[boundary - 1]
      const after = series[boundary]
      return before === null || after === null ? null : (before + after) / 2
    }))
    const project = (x, z, value) => ({
      x: padLeft + x * bucketWidth + z * depthX,
      y: padTop + totalDepthY + chartHeight - ((value - min_temp) / (max_temp - min_temp)) * chartHeight - z * depthY,
    })
    const edgeColor = scaleLineColor

    // Temperature axis at the front-left, with guides extending only along Z.
    const tempStep = chartHeight > 160 ? 10 : 20
    const axisBottom = project(0, 0, min_temp)
    const axisTop = project(0, 0, max_temp)
    ctx.strokeStyle = scaleLineColor
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(axisBottom.x, axisBottom.y)
    ctx.lineTo(axisTop.x, axisTop.y)
    ctx.stroke()
    const rearLeftBottom = project(0, sensors.length - 1, min_temp)
    const rearLeftTop = project(0, sensors.length - 1, max_temp)
    ctx.beginPath()
    ctx.moveTo(rearLeftBottom.x, rearLeftBottom.y)
    ctx.lineTo(rearLeftTop.x, rearLeftTop.y)
    ctx.stroke()
    const rearEdgeBottom = project(bucketCount, sensors.length - 1, min_temp)
    const rearEdgeTop = project(bucketCount, sensors.length - 1, max_temp)
    ctx.beginPath()
    ctx.moveTo(rearEdgeBottom.x, rearEdgeBottom.y)
    ctx.lineTo(rearEdgeTop.x, rearEdgeTop.y)
    ctx.stroke()
    for (let sensor = 1; sensor < sensors.length - 1; sensor++) {
      const bottom = project(0, sensor, min_temp)
      const top = project(0, sensor, max_temp)
      ctx.beginPath()
      ctx.moveTo(bottom.x, bottom.y)
      ctx.lineTo(top.x, top.y)
      ctx.stroke()
    }
    for (let hour = hourStep; hour < this._hours; hour += hourStep) {
      const bucket = hour / bucketHours
      const bottom = project(bucket, sensors.length - 1, min_temp)
      const top = project(bucket, sensors.length - 1, max_temp)
      ctx.beginPath()
      ctx.moveTo(bottom.x, bottom.y)
      ctx.lineTo(top.x, top.y)
      ctx.stroke()
    }
    ctx.fillStyle = scaleTextColor
    ctx.font = '10px sans-serif'
    ctx.textAlign = 'right'
    for (let temperature = Math.ceil(min_temp / tempStep) * tempStep; temperature <= max_temp; temperature += tempStep) {
      const front = project(0, 0, temperature)
      const back = project(0, sensors.length - 1, temperature)
      ctx.strokeStyle = scaleLineColor
      ctx.beginPath()
      ctx.moveTo(front.x, front.y)
      ctx.lineTo(back.x, back.y)
      ctx.stroke()
      const rearStart = project(0, sensors.length - 1, temperature)
      const rearEnd = project(bucketCount, sensors.length - 1, temperature)
      ctx.beginPath()
      ctx.moveTo(rearStart.x, rearStart.y)
      ctx.lineTo(rearEnd.x, rearEnd.y)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(front.x - 3, front.y)
      ctx.lineTo(front.x, front.y)
      ctx.stroke()
      ctx.fillText(`${temperature}°`, front.x - 5, front.y + 3)
    }
    // ── Colored surface (back to front) ──────────────────────────────────────
    const hourStepBuckets = Math.round(hourStep / bucketHours)

    for (let sensor = sensors.length - 2; sensor >= 0; sensor--) {
      const isFirstBand = sensor === 0
      const isLastBand  = sensor === sensors.length - 2

      // Right side face at x=bucketCount
      const frontValue = vertices[sensor][bucketCount]
      const backValue  = vertices[sensor + 1][bucketCount]
      if (frontValue !== null && backValue !== null) {
        const frontTop  = project(bucketCount, sensor,     frontValue)
        const backTop   = project(bucketCount, sensor + 1, backValue)
        const backBase  = project(bucketCount, sensor + 1, min_temp)
        const frontBase = project(bucketCount, sensor,     min_temp)
        const cf = tempToRGB(frontValue, min_temp, max_temp)
        const cb = tempToRGB(backValue,  min_temp, max_temp)
        const sideEdges = ['top', 'left']
        if (isFirstBand) sideEdges.push('bottom')
        if (isLastBand)  sideEdges.push('right')
        fillQuad(ctx,
          { ...frontTop,  ...cf },
          { ...backTop,   ...cb },
          { ...backBase,  ...cb },
          { ...frontBase, ...cf },
          { strips: 4, highlightEdges: sideEdges, edgeWidth: 2 }
        )
      }

      // Top surface cells
      for (let bucket = 0; bucket < bucketCount; bucket++) {
        const leftFrontValue  = vertices[sensor][bucket]
        const rightFrontValue = vertices[sensor][bucket + 1]
        const leftBackValue   = vertices[sensor + 1][bucket]
        const rightBackValue  = vertices[sensor + 1][bucket + 1]
        if ([leftFrontValue, rightFrontValue, leftBackValue, rightBackValue].includes(null)) continue
        const leftFront  = project(bucket,     sensor,     leftFrontValue)
        const rightFront = project(bucket + 1, sensor,     rightFrontValue)
        const rightBack  = project(bucket + 1, sensor + 1, rightBackValue)
        const leftBack   = project(bucket,     sensor + 1, leftBackValue)
        const surfaceEdges = ['top']
        if (isLastBand)                                    surfaceEdges.push('bottom')
        if (bucket > 0 && bucket % hourStepBuckets === 0) surfaceEdges.push('left')
        fillQuad(ctx,
          { ...leftFront,  ...tempToRGB(leftFrontValue,  min_temp, max_temp) },
          { ...rightFront, ...tempToRGB(rightFrontValue, min_temp, max_temp) },
          { ...rightBack,  ...tempToRGB(rightBackValue,  min_temp, max_temp) },
          { ...leftBack,   ...tempToRGB(leftBackValue,   min_temp, max_temp) },
          { strips: 8, highlightEdges: surfaceEdges, edgeWidth: 2 }
        )
      }
    }

    // Front face (z=0 vertical wall) — drawn last so it occludes back elements.
    for (let bucket = 0; bucket < bucketCount; bucket++) {
      const leftValue  = vertices[0][bucket]
      const rightValue = vertices[0][bucket + 1]
      if (leftValue === null || rightValue === null) continue
      const leftTop   = project(bucket,     0, leftValue)
      const rightTop  = project(bucket + 1, 0, rightValue)
      const rightBase = project(bucket + 1, 0, min_temp)
      const leftBase  = project(bucket,     0, min_temp)
      const cl = tempToRGB(leftValue,  min_temp, max_temp)
      const cr = tempToRGB(rightValue, min_temp, max_temp)
      const frontEdges = ['top', 'bottom']
      if (bucket % hourStepBuckets === 0) frontEdges.push('left')
      if (bucket === bucketCount - 1)     frontEdges.push('right')
      fillQuad(ctx,
        { ...leftTop,   ...cl },
        { ...rightTop,  ...cr },
        { ...rightBase, ...cr },
        { ...leftBase,  ...cl },
        { strips: 8, highlightEdges: frontEdges, edgeWidth: 2 }
      )
    }

    // Left face connecting sensors at x=0 (scale color, not temperature color).
    ctx.lineWidth = 1
    ctx.strokeStyle = edgeColor
    ctx.beginPath()
    for (let sensor = 0; sensor < sensors.length; sensor++) {
      const value = vertices[sensor][0]
      if (value === null) continue
      const point = project(0, sensor, value)
      if (sensor === 0 || vertices[sensor - 1][0] === null) ctx.moveTo(point.x, point.y)
      else ctx.lineTo(point.x, point.y)
    }
    ctx.stroke()

    // Time labels.
    ctx.fillStyle = scaleTextColor
    ctx.font = '10px sans-serif'
    ctx.textAlign = 'center'
    for (let hour = hourStep; hour < this._hours; hour += hourStep) {
      const x = padLeft + (hour / this._hours) * chartWidth
      const time = new Date(this._startTime + hour * HOUR_MS)
      const label = this._hours <= 48
        ? `${time.getHours().toString().padStart(2, '0')}:00`
        : `${time.getDate()}.${(time.getMonth() + 1).toString().padStart(2, '0')}.`
      ctx.fillText(label, x, padTop + totalDepthY + chartHeight + 14)
      const rearTop = project(hour / bucketHours, sensors.length - 1, max_temp)
      ctx.fillText(label, rearTop.x, rearTop.y - 4)
    }
  }

  _timeWeightedMean(series, start, end) {
    if (series.length === 0) return null
    let current = null
    let currentTime = start
    let total = 0
    let duration = 0

    for (const point of series) {
      if (point.t <= start) current = point.v
      else if (point.t < end) {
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

customElements.define('puffer-history-surface', PufferHistorySurface)
