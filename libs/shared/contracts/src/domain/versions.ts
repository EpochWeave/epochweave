/** Versions "MAJOR.MINOR.PATCH[-pre]", as modules and connectors carry them. */
export interface Version {
  major: number;
  minor: number;
  patch: number;
  pre: string | undefined;
}

const VERSION = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;

export function parseVersion(text: string): Version {
  const m = VERSION.exec(text.trim());
  if (!m) throw new Error(`Invalid version "${text}"`);
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre: m[4] };
}

export function compareVersions(a: string, b: string): number {
  const x = parseVersion(a);
  const y = parseVersion(b);
  for (const k of ['major', 'minor', 'patch'] as const) {
    if (x[k] !== y[k]) return x[k] < y[k] ? -1 : 1;
  }
  if (x.pre === y.pre) return 0;
  if (x.pre === undefined) return 1; // 1.0.0 > 1.0.0-beta
  if (y.pre === undefined) return -1;
  return x.pre < y.pre ? -1 : 1;
}
