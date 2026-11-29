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
export function fillQuad(ctx, tl, tr, br, bl, opts = {}) {
  const { highlightEdges = [], edgeWidth = 1.5, edgeDarken = 0.2, strips = 32 } = opts

  for (let i = 0; i < strips; i++) {
    const t0 = i / strips
    const t1 = (i + 1) / strips

    // Interpolate along left edge (tl → bl)
    const lx0 = tl.x + (bl.x - tl.x) * t0, ly0 = tl.y + (bl.y - tl.y) * t0
    const lr0 = tl.r + (bl.r - tl.r) * t0, lg0 = tl.g + (bl.g - tl.g) * t0, lb0 = tl.b + (bl.b - tl.b) * t0

    const lx1 = tl.x + (bl.x - tl.x) * t1, ly1 = tl.y + (bl.y - tl.y) * t1
    const lr1 = tl.r + (bl.r - tl.r) * t1, lg1 = tl.g + (bl.g - tl.g) * t1, lb1 = tl.b + (bl.b - tl.b) * t1

    // Interpolate along right edge (tr → br)
    const rx0 = tr.x + (br.x - tr.x) * t0, ry0 = tr.y + (br.y - tr.y) * t0
    const rr0 = tr.r + (br.r - tr.r) * t0, rg0 = tr.g + (br.g - tr.g) * t0, rb0 = tr.b + (br.b - tr.b) * t0

    const rx1 = tr.x + (br.x - tr.x) * t1, ry1 = tr.y + (br.y - tr.y) * t1
    const rr1 = tr.r + (br.r - tr.r) * t1, rg1 = tr.g + (br.g - tr.g) * t1, rb1 = tr.b + (br.b - tr.b) * t1

    // Mid-strip colours for the gradient direction vector
    const lrm = (lr0 + lr1) / 2, lgm = (lg0 + lg1) / 2, lbm = (lb0 + lb1) / 2
    const rrm = (rr0 + rr1) / 2, rgm = (rg0 + rg1) / 2, rbm = (rb0 + rb1) / 2
    const lxm = (lx0 + lx1) / 2, lym = (ly0 + ly1) / 2
    const rxm = (rx0 + rx1) / 2, rym = (ry0 + ry1) / 2

    const gradient = ctx.createLinearGradient(lxm, lym, rxm, rym)
    gradient.addColorStop(0, `rgb(${Math.round(lrm)},${Math.round(lgm)},${Math.round(lbm)})`)
    gradient.addColorStop(1, `rgb(${Math.round(rrm)},${Math.round(rgm)},${Math.round(rbm)})`)

    ctx.beginPath()
    ctx.moveTo(lx0, ly0)
    ctx.lineTo(rx0, ry0)
    ctx.lineTo(rx1, ry1)
    ctx.lineTo(lx1, ly1)
    ctx.closePath()
    ctx.fillStyle = gradient
    ctx.fill()
  }

  if (highlightEdges.length === 0) return

  const strokeEdge = (p1, p2) => {
    ctx.beginPath()
    ctx.moveTo(p1.x, p1.y)
    ctx.lineTo(p2.x, p2.y)
    ctx.strokeStyle = `rgba(0,0,0,${edgeDarken})`
    ctx.lineWidth = edgeWidth
    ctx.stroke()
  }

  for (const edge of highlightEdges) {
    if (edge === 'top')    strokeEdge(tl, tr)
    if (edge === 'right')  strokeEdge(tr, br)
    if (edge === 'bottom') strokeEdge(bl, br)
    if (edge === 'left')   strokeEdge(tl, bl)
  }
}
