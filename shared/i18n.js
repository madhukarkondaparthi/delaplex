// Per-language content. Each item stores English as its base data and translations as sparse
// overrides in data._i18n[lang], mirroring the schema shape (repeater rows aligned by index).
export const BASE_LANG = 'en';
const TEXT_TYPES = new Set(['text', 'textarea', 'markdown', 'list']);

export function isTranslatable(f) {
  if (f.noTranslate) return false;
  if (TEXT_TYPES.has(f.type)) return true;
  if (f.type === 'repeater' || f.type === 'group') return f.fields.some(isTranslatable);
  return false;
}

const empty = v => v == null || v === '' || (Array.isArray(v) && !v.some(x => x !== '' && x != null));

// base + overrides → localized copy (missing translations fall back to English).
export function localize(fields, base, over) {
  if (!over) return base;
  const out = { ...base };
  for (const f of fields) {
    if (!isTranslatable(f)) continue;
    const o = over[f.name];
    if (o == null) continue;
    if (f.type === 'group') out[f.name] = localize(f.fields, base?.[f.name] || {}, o);
    else if (f.type === 'repeater') out[f.name] = (base?.[f.name] || []).map((row, i) => localize(f.fields, row, o[i]));
    else if (f.type === 'list') out[f.name] = (base?.[f.name] || []).map((x, i) => (o[i] ? o[i] : x));
    else if (!empty(o)) out[f.name] = o;
  }
  return out;
}

// localized form values → sparse overrides (only text that differs from English is stored).
export function extract(fields, base, loc) {
  const out = {};
  for (const f of fields) {
    if (!isTranslatable(f)) continue;
    const b = base?.[f.name], l = loc?.[f.name];
    if (f.type === 'group') { const g = extract(f.fields, b || {}, l || {}); if (Object.keys(g).length) out[f.name] = g; }
    else if (f.type === 'repeater') {
      const rows = (b || []).map((row, i) => extract(f.fields, row, (l || [])[i] || {}));
      if (rows.some(r => Object.keys(r).length)) out[f.name] = rows;
    } else if (f.type === 'list') {
      const arr = (b || []).map((x, i) => { const v = (l || [])[i]; return v && v !== x ? String(v) : ''; });
      if (arr.some(Boolean)) out[f.name] = arr;
    } else if (!empty(l) && l !== b) out[f.name] = String(l);
  }
  return out;
}

// Share of translatable text fields that have a translation (for the admin's progress badge).
export function coverage(fields, base, over, meta = {}) {
  // meta: data._i18n._meta[lang] — fields the translator kept identical to English (brand names) count as done.
  let total = 0, done = 0;
  const has = (path, v) => !empty(v) || !!meta?.[path.join('.')];
  const walk = (fs, b, o, pre) => fs.forEach(f => {
    if (!isTranslatable(f)) return;
    const p = [...pre, f.name];
    if (f.type === 'group') return walk(f.fields, b?.[f.name] || {}, o?.[f.name] || {}, p);
    if (f.type === 'repeater') return (b?.[f.name] || []).forEach((row, i) => walk(f.fields, row, o?.[f.name]?.[i] || {}, [...p, i]));
    if (f.type === 'list') return (b?.[f.name] || []).forEach((x, i) => { if (x) { total++; if (has([...p, i], o?.[f.name]?.[i])) done++; } });
    if (!empty(b?.[f.name])) { total++; if (has(p, o?.[f.name])) done++; }
  });
  walk(fields, base, over, []);
  return total ? Math.round(done / total * 100) : 100;
}
