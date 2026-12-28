import { compareVersions, parseVersion } from '@ew/shared/contracts';

/**
 * Ranges in module manifests: "1.2.3", "^1.2.3", "~1.2.3", ">=1.2.3", "*", or several joined by
 * spaces (all must hold).
 */
function satisfiesOne(version: string, range: string): boolean {
  if (range === '*' || range === '') return true;
  const v = parseVersion(version);
  const op = /^(\^|~|>=|<=|>|<|=)?(.*)$/.exec(range);
  const kind = op?.[1] ?? '=';
  const target = op?.[2] ?? range;
  const t = parseVersion(target);
  const cmp = compareVersions(version, target);
  switch (kind) {
    case '=':
      return cmp === 0;
    case '>=':
      return cmp >= 0;
    case '>':
      return cmp > 0;
    case '<=':
      return cmp <= 0;
    case '<':
      return cmp < 0;
    case '~':
      return cmp >= 0 && v.major === t.major && v.minor === t.minor;
    case '^':
      if (cmp < 0) return false;
      if (t.major > 0) return v.major === t.major;
      if (t.minor > 0) return v.major === 0 && v.minor === t.minor;
      return v.major === 0 && v.minor === 0 && v.patch === t.patch;
    default:
      return false;
  }
}

export function satisfies(version: string, range: string): boolean {
  return range
    .trim()
    .split(/\s+/)
    .every((part) => satisfiesOne(version, part));
}
