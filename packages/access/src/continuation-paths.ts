export type ContinuationPathPolicy = {
  routes: Readonly<Record<string, { path: string }>>;
  allowed: readonly string[];
  path(routeId: string, params?: Record<string, string>): string;
  home: string;
  validate(routeId: string, target: URL): boolean;
};

export function continuationPaths(policy: ContinuationPathPolicy) {
  const allowed = policy.allowed.map((routeId) => {
    const path = policy.routes[routeId].path;
    const params = Array.from(path.matchAll(/\{([^}]+)\}/g), (match) => match[1]);
    return { routeId, params, pathname: new RegExp(`^${path.replace(/\{[^}]+\}/g, '([A-Za-z0-9_-]+)')}$`) };
  });

  function identifyResume(path: string) {
    for (const route of allowed) {
      const values = route.pathname.exec(path);
      if (values) return { routeId: route.routeId, params: Object.fromEntries(route.params.map((name, index) => [name, values[index + 1]])) };
    }
    return undefined;
  }

  function resolveResume(routeId: string, params: Record<string, string>) {
    const route = allowed.find((entry) => entry.routeId === routeId);
    if (!route || Object.keys(params).length !== route.params.length || route.params.some((name) => !params[name])) return undefined;
    return policy.path(routeId, params);
  }

  function safeResume(entry: string | undefined | null, origin: URL) {
    const home = policy.path(policy.home);
    if (!entry?.startsWith('/') || entry.length > 1024) return home;
    let target: URL;
    try {
      target = new URL(entry, origin);
    } catch {
      return home;
    }
    const route = identifyResume(target.pathname);
    if (target.origin !== origin.origin || !route || !policy.validate(route.routeId, target)) return home;
    return target.pathname + target.search + target.hash;
  }
  return { identifyResume, resolveResume, safeResume };
}
