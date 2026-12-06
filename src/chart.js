// Tiny dependency-free SVG line chart for cumulative PnL.
export function cumulativeChart(series, { fmtTime, fmtUsd, width = 1000 } = {}) {
  const W = Math.max(280, Math.round(width)), H = 220, P = { l: 56, r: 12, t: 12, b: 26 };
  if (!series.length) return `<svg viewBox="0 0 ${W} ${H}"><text x="${W / 2}" y="${H / 2}" fill="#8da0b8" text-anchor="middle" font-size="16">No fills in this range</text></svg>`;
  const pts = [{ t: series[0].t, v: 0 }, ...series];
  const t0 = pts[0].t, t1 = Math.max(pts[pts.length - 1].t, t0 + 1);
  let lo = Math.min(0, ...pts.map((p) => p.v)), hi = Math.max(0, ...pts.map((p) => p.v));
  if (hi - lo < 1e-9) { hi += 1; lo -= 1; }
  const pad = (hi - lo) * 0.08; lo -= pad; hi += pad;
  const x = (t) => P.l + ((t - t0) / (t1 - t0)) * (W - P.l - P.r);
  const y = (v) => P.t + (1 - (v - lo) / (hi - lo)) * (H - P.t - P.b);
  let d = "";
  pts.forEach((p, i) => { d += i ? `H${x(p.t).toFixed(1)}V${y(p.v).toFixed(1)}` : `M${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`; });
  const last = pts[pts.length - 1].v;
  const col = last >= 0 ? "#3ddc97" : "#ff6b6b";
  const ticks = [lo + pad, 0, hi - pad].filter((v, i, a) => a.indexOf(v) === i);
  const yt = ticks.map((v) => `<line x1="${P.l}" x2="${W - P.r}" y1="${y(v)}" y2="${y(v)}" stroke="#223047" ${v === 0 ? "" : 'stroke-dasharray="4 4"'}/><text x="${P.l - 6}" y="${y(v) + 4}" fill="#8da0b8" font-size="12" text-anchor="end">${fmtUsd ? fmtUsd(v, true) : v.toFixed(0)}</text>`).join("");
  const xt = [t0, (t0 + t1) / 2, t1].map((t, i) => `<text x="${x(t)}" y="${H - 6}" fill="#8da0b8" font-size="12" text-anchor="${["start", "middle", "end"][i]}">${fmtTime ? fmtTime(t) : t}</text>`).join("");
  const area = `${d}V${y(0)}H${x(pts[0].t)}Z`;
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Cumulative realized PnL">
${yt}${xt}<path d="${area}" fill="${col}" opacity=".12"/><path d="${d}" fill="none" stroke="${col}" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>`;
}
