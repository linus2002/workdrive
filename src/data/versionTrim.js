/**
 * Trim a version list (newest first) to `keep` entries. The original uploaded file (the oldest version that holds
 * stored bytes: the .docx/.xlsx/.pptx as it was uploaded) is always kept, so hours of automatic versions during
 * live editing never push it out. Returns { kept, dropped }.
 */
export function trimVersions(all, keep) {
  const list = Array.isArray(all) ? all : [];
  if (!(keep < list.length)) return { kept: list, dropped: [] };
  let orig = -1;
  for (let i = list.length - 1; i >= 0; i--) if (list[i]?.hasBlob) { orig = i; break; }
  if (orig < keep || keep < 2) return { kept: list.slice(0, keep), dropped: list.slice(keep) };
  const kept = [...list.slice(0, keep - 1), list[orig]];
  return { kept, dropped: list.filter((v, i) => i >= keep - 1 && i !== orig) };
}
