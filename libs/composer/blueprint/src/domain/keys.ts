/** "Monthly rent" -> "monthlyRent": a readable identifier, starting with a lowercase letter. */
export function keyOf(label: string, max = 40): string {
  const words = label
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/[^\x20-\x7e]/g, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const first = words.findIndex((w) => /[a-zA-Z]/.test(w));
  const kept = first < 0 ? [] : [words[first]?.replace(/^[^a-zA-Z]+/, '') ?? '', ...words.slice(first + 1)];
  const key = kept.map((w, i) => (i === 0 ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())).join('');
  return key.slice(0, max);
}

/** Same words, any case or punctuation. */
export function sameName(a: string, b: string): boolean {
  return keyOf(a, 200) === keyOf(b, 200);
}
