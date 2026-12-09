// Deterministic scoring of one answer: which entities it names and which
// domains it read or cited. No AI involved, so results are repeatable.

export function domainOf(url) {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Aliases match case-insensitively on word boundaries, with "+", "&" and "and"
// treated as the same joiner ("Acme Mill + Supply" = "Acme Mill & Supply").
export function aliasRegex(alias) {
  const parts = alias
    .trim()
    .split(/\s+/)
    .map((w) => (/^(\+|&|and)$/i.test(w) ? "(?:\\+|&|and)" : escape(w)));
  return new RegExp(`(?<![\\p{L}\\p{N}])${parts.join("\\s*")}(?![\\p{L}\\p{N}])`, "giu");
}

export function findMentions(text, entities) {
  const found = [];
  for (const e of entities) {
    let count = 0;
    let firstPos = -1;
    const spans = [];
    // Longest alias first so "Acme Mill + Supply" is not also counted as "Acme Mill".
    const aliases = [...new Set([e.name, ...(e.aliases ?? [])])].sort((a, b) => b.length - a.length);
    for (const alias of aliases) {
      for (const m of text.matchAll(aliasRegex(alias))) {
        const start = m.index;
        const end = start + m[0].length;
        if (spans.some(([s, en]) => start < en && end > s)) continue;
        spans.push([start, end]);
        count++;
        if (firstPos === -1 || start < firstPos) firstPos = start;
      }
    }
    if (count) found.push({ entityId: e.id, count, firstPos });
  }
  return found;
}

export function dedupeSources(sources) {
  const byUrl = new Map();
  for (const s of sources) {
    const domain = domainOf(s.url);
    if (!domain) continue;
    const prev = byUrl.get(s.url);
    if (prev) {
      prev.cited ||= s.cited;
      prev.title ??= s.title;
    } else {
      byUrl.set(s.url, { url: s.url, domain, title: s.title ?? null, cited: !!s.cited });
    }
  }
  return [...byUrl.values()];
}

export function ownsDomain(entity, domain) {
  return (entity.domains ?? []).some((d) => domain === d || domain.endsWith(`.${d}`));
}

// Some engines name their sources in the answer text ("(example.com)" or a
// link) instead of attaching structured citations. A source the engine read
// and then names in its answer counts as cited.
export function markTextCitations(sources, text) {
  const t = (text ?? "").toLowerCase();
  return sources.map((s) => {
    if (s.cited) return s;
    const re = new RegExp(`(?<![a-z0-9.-])(?:www[.])?${escape(s.domain)}(?![a-z0-9-]|[.][a-z0-9])`);
    return re.test(t) ? { ...s, cited: true } : s;
  });
}
