type EffectiveEdition = { id: string; status: string; effectiveAt?: string | null };

export function effectiveEditionSuccessors(editions: readonly EffectiveEdition[]) {
  const effective = editions.filter(({ status, effectiveAt }) => effectiveAt && (status === 'in_force' || status === 'historical'));
  effective.sort((left, right) => Date.parse(left.effectiveAt!) - Date.parse(right.effectiveAt!));
  const replacements = new Map<string, string>();
  for (const [index, edition] of effective.entries()) {
    const replacedAt = effective[index + 1]?.effectiveAt;
    if (replacedAt) replacements.set(edition.id, replacedAt);
  }
  return replacements;
}
