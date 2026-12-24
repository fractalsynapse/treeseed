type BindingConfig<Key extends string> = { [Property in Key]: string } | { fromDeployment: true };

export function treeDxBindingSchema(key: 'origin' | 'repository') {
  return {
    type: 'object',
    additionalProperties: false,
    properties: { [key]: { type: 'string', minLength: 1 }, fromDeployment: { const: true } },
    oneOf: [
      { properties: { [key]: true }, required: [key] },
      { properties: { fromDeployment: true }, required: ['fromDeployment'] },
    ],
  };
}

export function treeDxBindingValue(key: 'origin' | 'repository', config: unknown, env = process.env) {
  const binding = config as BindingConfig<typeof key>;
  if (!('fromDeployment' in binding)) return binding[key];
  const name = key === 'origin' ? 'TREESEED_TREEDX_ORIGIN' : 'TREESEED_TREEDX_REPOSITORY';
  const value = env[name]?.trim();
  if (!value) throw new Error('The TreeDX deployment binding must supply ' + name + '.');
  return value;
}
