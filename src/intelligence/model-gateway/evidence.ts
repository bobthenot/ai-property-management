/** Grounding checks: an excerpt must appear in what the model was shown. */

const normalize = (s: string) => s.toLowerCase().replace(/\s+/g, " ").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').trim();

export function excerptInSources(excerpt: string, sources: Record<string, string>): boolean {
  const e = normalize(excerpt);
  if (e.length < 3) return false;
  return Object.values(sources).some((s) => normalize(s).includes(e));
}
