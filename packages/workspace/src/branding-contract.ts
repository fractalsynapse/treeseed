export const brandSlots = ['logo', 'wordmark', 'favicon'] as const;
export type BrandSlot = typeof brandSlots[number];
export type WorkspaceBranding = Partial<Record<`${BrandSlot}Path`, string>>;
export type BrandProfile = { revision: number; profile: { name: string; appOrigin: string; branding?: WorkspaceBranding } };
