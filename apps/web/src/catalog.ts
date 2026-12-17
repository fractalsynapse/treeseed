export const sitemapCatalog = new URL('../specs/sitemap.yaml', import.meta.url);

export type SiteRoute = { label: string; path: string; operations?: string[] };
export type SitemapCatalog = { routes: Record<string, SiteRoute> };
