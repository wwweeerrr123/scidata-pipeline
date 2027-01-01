/** Pure SVG chart renderers extracted from app.ts (SVG strings only, no DOM mutation). */
import { esc, fmtInt, fmtPct, num } from './format.ts'
import { fmtNum, type BubbleMetric, type CellSlice, type LineChartOptions, type Tone, type TreemapModel } from './chart-model.ts'
import type { ItemStatus } from './types.ts'

const RING_GRADIENTS: Record<ItemStatus | 'bench', [string, string]> = {
  ok: ['#34d399', '#22d3ee'],
  warn: ['#fbbf24', '#fb7185'],
  fail: ['#fb7185', '#fb923c'],
  info: ['#60a5fa', '#a78bfa'],
  bench: ['#a78bfa', '#f472b6'],
}

export function ringSvg(ratio: number, size = 64, stroke = 7, tone: ItemStatus | 'bench' = 'ok'): string {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0))
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  const dash = clamped * c
  const half = size / 2
  const [from, to] = RING_GRADIENTS[tone] ?? RING_GRADIENTS.ok
  const gradientId = `sd-rg-${tone}`
  return `<svg class="ring ring-${tone}" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" aria-hidden="true">`
    + `<defs><linearGradient id="${gradientId}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs>`
    + `<circle class="ring-track" cx="${half}" cy="${half}" r="${r}" fill="none" stroke-width="${stroke}"/>`
    + `<circle class="ring-val" cx="${half}" cy="${half}" r="${r}" fill="none" stroke="url(#${gradientId})" stroke-width="${stroke}" stroke-linecap="round" stroke-dasharray="${dash.toFixed(2)} ${c.toFixed(2)}" transform="rotate(-90 ${half} ${half})"/>`
    + `<text class="ring-text" x="${half}" y="${half + 4}" text-anchor="middle">${Math.round(clamped * 100)}%</text>`
    + '</svg>'
}
export function donutSvg(
  slices: readonly CellSlice[],
  opts: { size?: number; thickness?: number; center?: string; centerSub?: string } = {},
): string {
  const size = opts.size ?? 118
  const thickness = opts.thickness ?? 14
  const r = (size - thickness) / 2 - 2
  const cx = size / 2
  const c = 2 * Math.PI * r
  const total = slices.reduce((sum, s) => sum + Math.max(0, s.count), 0)
  if (total <= 0) return ''
  let offset = 0
  const segs = slices.filter((s) => s.count > 0).map((s) => {
    const frac = s.count / total
    const len = frac * c
    const visible = Math.max(0.8, len - 1.6)
    const dash = `${visible.toFixed(2)} ${(c - visible).toFixed(2)}`
    const seg = `<circle class="dn-seg t-${s.tone}" cx="${cx}" cy="${cx}" r="${r.toFixed(2)}" fill="none" stroke-width="${thickness}" stroke-dasharray="${dash}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 ${cx} ${cx})"><title>${esc(s.label)} ${fmtInt(s.count)} 格 · ${fmtPct(frac, 1)}</title></circle>`
    offset += len
    return seg
  }).join('')
  return `<svg class="chart-svg donut" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="单元格构成扇形图">`
    + `<circle class="dn-track" cx="${cx}" cy="${cx}" r="${r.toFixed(2)}" fill="none" stroke-width="${thickness}"/>${segs}`
    + `<text class="dn-big" x="${cx}" y="${cx - 1}" text-anchor="middle">${esc(opts.center ?? fmtInt(total))}</text>`
    + `<text class="dn-sub" x="${cx}" y="${cx + 12}" text-anchor="middle">${esc(opts.centerSub ?? '单元格')}</text></svg>`
}
export function treemapSvg(model: TreemapModel): string {
  const { width, height, groups } = model
  const body = groups.map((g) => {
    const cells = g.cells.map((c) => `<rect class="tm-cell t-${c.tone}" x="${c.x.toFixed(1)}" y="${c.y.toFixed(1)}" width="${Math.max(0, c.w).toFixed(1)}" height="${Math.max(0, c.h).toFixed(1)}" rx="4"><title>${esc(g.name)} · ${esc(c.label)} ${fmtInt(c.count)} 格</title></rect>`).join('')
    const showLabel = g.w >= 56 && g.h >= 34
    const label = showLabel
      ? `<text class="tm-name" x="${(g.x + 6).toFixed(1)}" y="${(g.y + 14).toFixed(1)}">${esc(g.name)}</text><text class="tm-sub" x="${(g.x + 6).toFixed(1)}" y="${(g.y + 25).toFixed(1)}">${fmtInt(g.total)} 行 · ${esc(g.type)}</text>`
      : ''
    return `<g class="tm-group t-${g.tone}" data-act="item" data-item-id="column:${esc(g.name)}" role="button" tabindex="0"><title>${esc(g.name)} · ${esc(g.type)} · ${fmtInt(g.total)} 格（点击固定详情）</title><rect class="tm-outer" x="${g.x.toFixed(1)}" y="${g.y.toFixed(1)}" width="${g.w.toFixed(1)}" height="${g.h.toFixed(1)}" rx="6"/>${cells}${label}</g>`
  }).join('')
  return `<svg class="chart-svg treemap" viewBox="0 0 ${width} ${height}" role="img" aria-label="列 × 质量树状图">${body}</svg>`
}
let lineChartSeq = 0

function lnTick(v: number, span: number): string {
  if (Math.abs(v - Math.round(v)) < 1e-6 && span >= 3) return v.toFixed(0)
  if (span >= 50) return v.toFixed(0)
  if (span >= 5) return v.toFixed(1)
  if (span >= 0.5) return v.toFixed(2)
  return v.toFixed(3)
}

export function lineChartSvg(opts: LineChartOptions): string {
  const { width, height, series } = opts
  const padL = 30
  const padR = 10
  const padT = 14
  const padB = 16
  const innerW = Math.max(1, width - padL - padR)
  const innerH = Math.max(1, height - padT - padB)
  const finite = series.flatMap((s) => s.values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v)))
  if (finite.length === 0 || series.length === 0) return ''
  let lo = opts.yMin ?? Math.min(...finite)
  let hi = opts.yMax ?? Math.max(...finite)
  if (opts.band) {
    lo = Math.min(lo, opts.band.center - opts.band.radius)
    hi = Math.max(hi, opts.band.center + opts.band.radius)
  }
  if (hi - lo < 1e-9) { hi += 1; lo -= 1 }
  const span = hi - lo
  const n = Math.max(...series.map((s) => s.values.length))
  const xAt = (i: number): number => padL + (n <= 1 ? innerW / 2 : (i / (n - 1)) * innerW)
  const yAt = (v: number): number => padT + (1 - (v - lo) / span) * innerH
  const out: string[] = []
  const late: string[] = []
  const defs: string[] = []
  const ticks = opts.yTicks && opts.yTicks.length > 0 ? opts.yTicks : [lo, lo + span / 2, hi]
  if (opts.band && opts.band.radius > 0) {
    const top = yAt(opts.band.center + opts.band.radius)
    const bottom = yAt(opts.band.center - opts.band.radius)
    out.push(`<rect class="ln-band t-${opts.band.tone}" x="${padL}" y="${top.toFixed(1)}" width="${innerW}" height="${Math.max(0, bottom - top).toFixed(1)}" rx="3"><title>${esc(`均值带 ±σ：${fmtNum(opts.band.center - opts.band.radius)} – ${fmtNum(opts.band.center + opts.band.radius)}`)}</title></rect>`)
  }
  out.push('<g class="ln-grid-g">')
  for (const tick of ticks) {
    if (tick < lo - 1e-9 || tick > hi + 1e-9) continue
    const y = yAt(tick)
    out.push(`<line class="ln-grid" x1="${padL}" y1="${y.toFixed(1)}" x2="${width - padR}" y2="${y.toFixed(1)}"/>`)
    out.push(`<text class="ln-tick" x="${padL - 4}" y="${(y + 3).toFixed(1)}" text-anchor="end">${lnTick(tick, span)}</text>`)
  }
  out.push('</g>')
  for (const t of opts.thresholds ?? []) {
    if (t.value < lo || t.value > hi) continue
    const y = yAt(t.value)
    out.push(`<line class="ln-thr t-${t.tone}" x1="${padL}" y1="${y.toFixed(1)}" x2="${width - padR}" y2="${y.toFixed(1)}"/>`)
    // label stays above the data layer so the series never strikes it through
    const labelW = 10 + [...t.label].reduce((s, ch) => s + (/[\u2e80-\u9fff\uff00-\uffef]/.test(ch) ? 9.2 : 5.4), 0)
    late.push(`<rect class="ln-thr-bg" x="${padL + 1}" y="${(y - 14.5).toFixed(1)}" width="${labelW.toFixed(1)}" height="12" rx="3"/><text class="ln-thr-t t-${t.tone}" x="${padL + 4}" y="${(y - 4.5).toFixed(1)}" text-anchor="start">${esc(t.label)}</text>`)
  }
  const baseY = padT + innerH
  for (const s of series) {
    const pts = s.values.map((v, i) => (typeof v === 'number' && Number.isFinite(v) ? { i, x: xAt(i), y: yAt(v), v } : null))
    const segs: Array<Array<{ i: number; x: number; y: number; v: number }>> = []
    let cur: Array<{ i: number; x: number; y: number; v: number }> = []
    for (const p of pts) {
      if (p) cur.push(p)
      else if (cur.length > 0) { segs.push(cur); cur = [] }
    }
    if (cur.length > 0) segs.push(cur)
    let gradId = ''
    if (s.area) {
      gradId = `ln-g${++lineChartSeq}`
      defs.push(`<linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--c-${s.tone});stop-opacity:.5"/><stop offset=".7" style="stop-color:var(--c-${s.tone});stop-opacity:.12"/><stop offset="1" style="stop-color:var(--c-${s.tone});stop-opacity:0"/></linearGradient>`)
    }
    for (const seg of segs) {
      const line = seg.map((p, k) => `${k === 0 ? 'M' : 'L'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ')
      if (s.area && seg.length > 1 && gradId) {
        const area = `${line} L${seg[seg.length - 1].x.toFixed(1)} ${baseY.toFixed(1)} L${seg[0].x.toFixed(1)} ${baseY.toFixed(1)} Z`
        out.push(`<path class="ln-area-g" d="${area}" fill="url(#${gradId})"/>`)
      }
      out.push(`<path class="ln-line t-${s.tone}${s.dotted ? ' is-dotted' : ''}" d="${line}" fill="none"/>`)
    }
    for (let k = 0; k < pts.length; k += 1) {
      const p = pts[k]
      if (!p) continue
      const atMarker = (opts.markers ?? []).some((m) => m.index === p.i && m.kind !== 'missing')
      const r = atMarker ? 2.5 : 2.2
      out.push(`<circle class="ln-dot t-${s.tone}" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${r}"><title>${esc(`${s.label ?? ''} ${opts.xLabels?.[p.i] ?? `#${p.i + 1}`}: ${fmtNum(p.v, 3)}`)}</title></circle>`)
    }
  }
  for (const m of opts.markers ?? []) {
    const x = xAt(m.index)
    if (m.kind === 'missing') {
      const y = padT + innerH - 5
      out.push(`<line class="ln-mk-missing" x1="${x.toFixed(1)}" y1="${padT}" x2="${x.toFixed(1)}" y2="${(padT + innerH).toFixed(1)}"/><circle class="ln-mk-ring" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.2"><title>${esc(m.label ?? '缺失')}</title></circle><text class="ln-mk-t" x="${x.toFixed(1)}" y="${(padT - 1).toFixed(1)}" text-anchor="middle">${esc(m.label ?? '缺失')}</text>`)
    } else if (m.kind === 'outlier') {
      const y = padT + 2
      out.push(`<path class="ln-mk-outlier" d="M${x.toFixed(1)} ${(y + 7).toFixed(1)} L${(x - 4.2).toFixed(1)} ${y.toFixed(1)} L${(x + 4.2).toFixed(1)} ${y.toFixed(1)} Z"><title>${esc(m.label ?? '异常')}</title></path><text class="ln-mk-t t-amber" x="${x.toFixed(1)}" y="${(y + 19).toFixed(1)}" text-anchor="middle">${esc(m.label ?? '异常')}</text>`)
    } else {
      const v = series[0]?.values[m.index]
      if (typeof v === 'number' && Number.isFinite(v)) {
        out.push(`<circle class="ln-mk-${m.kind}" cx="${x.toFixed(1)}" cy="${yAt(v).toFixed(1)}" r="3.6"><title>${esc(m.label ?? m.kind)}</title></circle>`)
      }
    }
  }
  const firstPts = series[0].values
    .map((v, i) => (typeof v === 'number' && Number.isFinite(v) ? { i, x: xAt(i), y: yAt(v), v } : null))
    .filter((p): p is { i: number; x: number; y: number; v: number } => p !== null)
  if (firstPts.length > 0) {
    const tone0 = series[0].tone
    const nearMarker = (index: number): boolean => (opts.markers ?? []).some((m) => m.kind !== 'missing' && Math.abs(m.index - index) <= 2)
    if (opts.extremeLabels) {
      let maxP = firstPts[0]
      let minP = firstPts[0]
      for (const p of firstPts) {
        if (p.v > maxP.v) maxP = p
        if (p.v < minP.v) minP = p
      }
      const fmtv = (v: number): string => fmtNum(v, span >= 20 ? 0 : 2)
      if (maxP.i !== minP.i) {
        if (!nearMarker(maxP.i)) {
          const maxTy = maxP.y - padT < 13 ? maxP.y + 12 : maxP.y - 6
          out.push(`<text class="ln-peak t-${tone0}" x="${maxP.x.toFixed(1)}" y="${maxTy.toFixed(1)}" text-anchor="middle">高 ${fmtv(maxP.v)}</text>`)
        }
        if (!nearMarker(minP.i)) {
          const minTy = minP.y > padT + innerH - 13 ? minP.y - 7 : minP.y + 13
          out.push(`<text class="ln-peak t-${tone0}" x="${minP.x.toFixed(1)}" y="${minTy.toFixed(1)}" text-anchor="middle">低 ${fmtv(minP.v)}</text>`)
        }
      }
    }
    if (opts.endLabel) {
      const last = firstPts[firstPts.length - 1]
      const anchor = last.x > width - padR - 32 ? 'end' : 'middle'
      const endTy = last.y - padT < 13 ? last.y + 12 : last.y - 6
      out.push(`<text class="ln-end t-${tone0}" x="${last.x.toFixed(1)}" y="${endTy.toFixed(1)}" text-anchor="${anchor}">末值 ${fmtNum(last.v, 2)}</text>`)
    }
  }
  const labels = opts.xLabels ?? []
  if (labels.length > 0) {
    const stride = opts.xStride && opts.xStride > 0 ? opts.xStride : Math.max(1, Math.ceil(n / 7))
    for (let i = 0; i < n; i += stride) {
      const text = labels[i]
      if (!text) continue
      const x = xAt(i)
      out.push(`<line class="ln-xtick" x1="${x.toFixed(1)}" y1="${baseY.toFixed(1)}" x2="${x.toFixed(1)}" y2="${(baseY + 3).toFixed(1)}"/>`)
      out.push(`<text class="ln-xl" x="${x.toFixed(1)}" y="${(height - 3).toFixed(1)}" text-anchor="middle">${esc(text)}</text>`)
    }
  }
  const defsHtml = defs.length > 0 ? `<defs>${defs.join('')}</defs>` : ''
  return `<svg class="chart-svg linechart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(opts.ariaLabel ?? '折线图')}">${defsHtml}${out.join('')}${late.join('')}</svg>`
}
export function bubbleChartSvg(metrics: readonly BubbleMetric[], opts: { width?: number; height?: number } = {}): string {
  if (metrics.length === 0) return ''
  const width = opts.width ?? 320
  const height = opts.height ?? 150
  const padL = 12
  const padR = 12
  const padT = 8
  const padB = 22
  const lo = Math.min(...metrics.map((m) => m.min))
  const hi = Math.max(...metrics.map((m) => m.max))
  const span = hi - lo || 1
  const innerW = width - padL - padR
  const xAt = (v: number): number => padL + ((v - lo) / span) * innerW
  const laneH = (height - padT - padB) / metrics.length
  const maxStd = Math.max(...metrics.map((m) => m.std), 1e-6)
  const out: string[] = []
  // axis
  const axisY = height - padB
  out.push(`<line class="bb-axis" x1="${padL}" y1="${axisY.toFixed(1)}" x2="${width - padR}" y2="${axisY.toFixed(1)}"/>`)
  for (const tick of [lo, lo + span / 2, hi]) {
    const x = xAt(tick)
    out.push(`<line class="bb-tickline" x1="${x.toFixed(1)}" y1="${axisY.toFixed(1)}" x2="${x.toFixed(1)}" y2="${(axisY + 4).toFixed(1)}"/><text class="ln-tick" x="${x.toFixed(1)}" y="${(axisY + 14).toFixed(1)}" text-anchor="middle">${fmtNum(tick, span >= 20 ? 0 : 1)}</text>`)
  }
  metrics.forEach((m, i) => {
    const cy = padT + laneH * (i + 0.5)
    const r = Math.max(11, Math.min(laneH * 0.34, 10 + (m.std / maxStd) * 22))
    const x = xAt(m.mean)
    const xmin = xAt(m.min)
    const xmax = xAt(m.max)
    out.push(`<g class="bb-row t-${m.tone}" data-act="item" data-item-id="${esc(m.itemId)}" role="button" tabindex="0">`
      + `<title>${esc(`${m.name} · 均值 ${m.mean} ± ${m.std} · 范围 [${m.min}, ${m.max}]（点击固定详情）`)}</title>`
      + `<line class="bb-wire" x1="${xmin.toFixed(1)}" y1="${cy.toFixed(1)}" x2="${xmax.toFixed(1)}" y2="${cy.toFixed(1)}"/>`
      + `<line class="bb-cap" x1="${xmin.toFixed(1)}" y1="${(cy - 5).toFixed(1)}" x2="${xmin.toFixed(1)}" y2="${(cy + 5).toFixed(1)}"/>`
      + `<line class="bb-cap" x1="${xmax.toFixed(1)}" y1="${(cy - 5).toFixed(1)}" x2="${xmax.toFixed(1)}" y2="${(cy + 5).toFixed(1)}"/>`
      + `<circle class="bb-bub" cx="${x.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r.toFixed(1)}"/>`
      + `<circle class="bb-mean" cx="${x.toFixed(1)}" cy="${cy.toFixed(1)}" r="2.4"/>`
      + `<text class="bb-name" x="${x.toFixed(1)}" y="${(cy - r - 3).toFixed(1)}" text-anchor="middle">${esc(m.name)}</text>`
      + `<text class="bb-val" x="${x.toFixed(1)}" y="${(cy + r + 9).toFixed(1)}" text-anchor="middle">x̄ ${m.mean.toFixed(3)} ± ${m.std.toFixed(3)}</text>`
      + '</g>')
  })
  return `<svg class="chart-svg bubble" viewBox="0 0 ${width} ${height}" role="img" aria-label="数值列分布圆圈图">${out.join('')}</svg>`
}
