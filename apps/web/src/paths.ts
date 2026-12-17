export function expandPath(path: string, parameters: Record<string, string>) {
  return path.replace(/\{([^}]+)\}/g, (_, name: string) => {
    const value = parameters[name];
    if (!value || value === '.' || value === '..') throw new Error(`Missing or invalid path parameter ${name}.`);
    return encodeURIComponent(value);
  });
}
