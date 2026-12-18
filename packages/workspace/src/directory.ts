export function visibleGroups<Group extends { id: string }>(groups: readonly Group[], permitted: readonly string[]) {
  const ids = new Set(permitted);
  return groups.filter(({ id }) => ids.has(id));
}

export function assignGroupRole<Role extends string>(roles: readonly Role[], value: string): Role | 'remove' | undefined {
  return value === 'remove' ? value : roles.find(role => role === value);
}
