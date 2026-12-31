import { sameName, type Blueprint, type BlueprintObject, type BlueprintRule } from '@ew/composer/blueprint';

/** The rule an example names: one of the record itself, or else of another that its save would break, such as the stock. */
export function refusingRule(
  bp: Blueprint,
  object: string,
  name: string,
): { readonly owner: BlueprintObject; readonly rule: BlueprintRule } | undefined {
  const own = bp.objects.filter((o) => sameName(o.name, object));
  for (const owner of [...own, ...bp.objects]) {
    const rule = owner.rules?.find((r) => sameName(r.name, name));
    if (rule) return { owner, rule };
  }
  return undefined;
}
