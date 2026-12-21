// AI readiness self-assessment: scoring shared by the website, the API and the PDF report.
// Dimensions, levels and advice are CMS content (Pages → AI readiness check).

export const MIN = 1, MAX = 5, STEP = 0.5;

/** Clamp and round one slider value. */
export const clampScore = v => {
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return Math.min(MAX, Math.max(MIN, Math.round(n / STEP) * STEP));
};

/** Average of all dimension scores, one decimal. Returns null unless every dimension has a valid value. */
export function totalScore(dimensions = [], values = {}) {
  if (!dimensions.length) return null;
  const vs = dimensions.map(d => clampScore(values[d.key]));
  if (vs.some(v => v == null)) return null;
  return Math.round((vs.reduce((a, b) => a + b, 0) / vs.length) * 10) / 10;
}

/** The maturity level for a total: the first level whose “up to” is not exceeded. */
export function levelFor(levels = [], score) {
  const sorted = [...levels].sort((a, b) => (Number(a.upTo) || MAX) - (Number(b.upTo) || MAX));
  const i = sorted.findIndex(l => score <= (Number(l.upTo) || MAX));
  const k = i < 0 ? sorted.length - 1 : i;
  return { ...(sorted[k] || {}), index: k, count: sorted.length };
}

/** Band for one dimension score, with the matching advice text. */
export function bandFor(dim = {}, v) {
  if (v < 2.5) return { key: 'low', label: 'Foundational', advice: dim.adviceLow };
  if (v < 4) return { key: 'mid', label: 'Developing', advice: dim.adviceMid };
  return { key: 'high', label: 'Advanced', advice: dim.adviceHigh };
}

/** The lowest-scoring dimensions (ties keep CMS order) — the priority focus areas. */
export function priorities(dimensions = [], values = {}, n = 2) {
  return dimensions.map((d, i) => ({ d, v: clampScore(values[d.key]) ?? MIN, i }))
    .sort((a, b) => a.v - b.v || a.i - b.i).slice(0, n).map(x => x.d);
}
