# home-assistant-cards

Custom Lovelace cards for Home Assistant — visualising a thermal storage tank
(Pufferspeicher) with current state and temperature history.

## Cards

| Card | Element | Description |
|------|---------|-------------|
| State | `puffer-state-card` | Tank silhouette with live temperature labels |
| History | `puffer-history-card` | Temperature history with time range buttons (24 h / 48 h / 7 d) |

`puffer-history-card` supports two views via the `view` config key:

| View | Description |
|------|-------------|
| `ribbons` *(default)* | One coloured ribbon per sensor, stacked in 3D perspective |
| `heatmap` | Continuous 3D temperature surface across all sensors |

## Initial setup in Home Assistant

1. Build the bundle: `npm run build`  
   (or run `./scripts/install` — it builds first automatically)

2. Copy `dist/puffer-card.js` to `/config/www/puffer-card.js` on the HA host.

3. In HA go to **Settings → Dashboards → ⋮ → Resources → Add resource**:
   - URL: `/local/puffer-card.js?v=1`
   - Type: **JavaScript Module**

4. Hard-reload the HA browser tab.

## Updating after code changes

```bash
./scripts/install
```

This builds the bundle and copies it to the HA host via SSH
(`hassio@homeassistant.local` by default, see [HA hostname](#ha-hostname) below).

**After every install you must tell HA to reload the resource**, otherwise the
browser keeps serving the cached file:

1. **Settings → Dashboards → ⋮ → Resources**
2. Find the row with `/local/puffer-card.js?v=…`
3. Click the edit icon and **increment the version number** (`?v=1` → `?v=2`)
4. Save — HA will now fetch the updated file on the next page load

> The `?v=N` query string is the cache-buster. HA and browsers cache JavaScript
> modules aggressively; bumping the number is the reliable way to force a reload.

## HA hostname

By default the script deploys to `homeassistant.local`.  To target a different
host (e.g. a fixed IP), write it into `gen/ha.txt`:

```bash
echo "192.168.0.11" > gen/ha.txt
```

This file is intentionally not committed to git.

## Development

```bash
npm install          # first time only
npm run build        # one-off build  →  dist/puffer-card.js
npm run dev          # watch mode — rebuilds on every save
./scripts/install    # build + deploy to HA
npm run lint         # ESLint check
```

### Local test pages

The `test/` directory contains HTML pages that import directly from `src/`.
They require a local server (ES module imports don't work over `file://`):

```bash
npm run serve   # starts a static server at http://localhost:3000
```

| File | What it shows |
|------|---------------|
| `card-test.html` | Ribbon view **and** surface view with synthetic data |
| `heatmap-test.html` | 2D cross-section heatmap (time × depth, colour = temperature) |
| `surface-test.html` | 3D perspective surface (`puffer-history-surface`) |
| `quad-test.html` | `fillQuad` primitive with bilinear colour interpolation |

## Card configuration

### puffer-state-card

```yaml
type: custom:puffer-state-card
sensors:
  - sensor.puffer_temp_bottom
  - sensor.puffer_temp_mid_low
  - sensor.puffer_temp_mid_high
  - sensor.puffer_temp_top
min_temp: 20   # optional, default 20
max_temp: 95   # optional, default 95
```

### puffer-history-card

```yaml
type: custom:puffer-history-card
sensors:
  - sensor.puffer_temp_bottom
  - sensor.puffer_temp_mid_low
  - sensor.puffer_temp_mid_high
  - sensor.puffer_temp_top
view: ribbons   # 'ribbons' (default) or 'heatmap'
min_temp: 20
max_temp: 95
```

Sensors are listed from bottom to top of the tank; that order determines the
depth axis in both views.
