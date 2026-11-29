import { tempToColor } from './temperature-color.js'

class PufferStateCard extends HTMLElement {
  constructor() {
    super()
    this.attachShadow({ mode: 'open' })
  }

  setConfig(config) {
    if (!config.sensors || config.sensors.length < 1) {
      throw new Error('puffer-state-card: sensors array required')
    }
    this._config = { min_temp: 20, max_temp: 95, ...config }
    this._render()
  }

  set hass(hass) {
    this._hass = hass
    this._update()
  }

  _render() {
    const { sensors } = this._config
    // One label element per sensor, positioned absolutely inside the tank
    const labels = sensors.map((_, i) => `<div class="temp-label" id="label-${i}">–</div>`).join('')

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
      </ha-card>`
  }

  _update() {
    if (!this._hass || !this._config) return
    const { sensors, min_temp, max_temp } = this._config

    const temps = sensors.map(id => {
      const s = this._hass.states[id]
      if (!s) return null
      const v = parseFloat(s.state)
      return isNaN(v) ? null : v
    })

    // Update gradient (sensor 0 = bottom, N-1 = top)
    const gradEl = this.shadowRoot.getElementById('gradient')
    if (gradEl && temps.length > 0) {
      const stops = temps.map((t, i) => {
        const pct = (i / Math.max(temps.length - 1, 1)) * 100
        return `${t !== null ? tempToColor(t, min_temp, max_temp) : '#bbb'} ${pct.toFixed(1)}%`
      }).join(', ')
      gradEl.style.background = `linear-gradient(to top, ${stops})`
    }

    // Position each label within the straight-walled section of the tank,
    // keeping them clear of the rounded caps (border-radius = 40px, height = 260px).
    const TANK_HEIGHT = 260
    const TANK_RADIUS = 40
    const usable = TANK_HEIGHT - 2 * TANK_RADIUS

    temps.forEach((t, i) => {
      const label = this.shadowRoot.getElementById(`label-${i}`)
      if (!label) return
      const frac = i / Math.max(temps.length - 1, 1) // 0 = bottom, 1 = top
      // topPx: TANK_RADIUS at the top sensor, TANK_RADIUS+usable at the bottom sensor
      const topPx = TANK_RADIUS + (1 - frac) * usable
      label.style.top = `${topPx.toFixed(1)}px`
      label.textContent = t !== null ? `${t.toFixed(1)} °C` : '–'
    })
  }
}

customElements.define('puffer-state-card', PufferStateCard)
