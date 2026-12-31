import { sameName } from './keys';

/** A role of the workspace, for work that names one. */
export interface NamedRole {
  readonly key: string;
  readonly label: string;
}

/** The keys of the roles named; what is said of a name that is no role goes to `refuse`. */
export function rolesNamed(names: readonly string[], roles: readonly NamedRole[], refuse: (what: string) => void): string[] {
  return names.flatMap((name) => {
    const hit = roles.find((r) => r.key === name || sameName(r.label, name) || sameName(`${r.label}s`, name));
    if (!hit) refuse(`there is no role "${name}"; the roles are ${roles.map((r) => r.label).join(', ')}`);
    return hit ? [hit.key] : [];
  });
}
