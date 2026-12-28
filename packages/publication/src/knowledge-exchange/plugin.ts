import { definePlugin } from '../../../sdk/src/sdk.ts';
import type {} from '../../../runtime/src/database.ts';
import type {} from '../../../runtime/src/runtime.ts';
import type {} from '../../../knowledge/src/treedx-content-storage.ts';
import { knowledgeExchange, type KnowledgeExchangePolicy } from './exchange.ts';
import { platfolioKnowledgeGateway } from './gateway.ts';
import { knowledgeDeployment } from './deployment.ts';

export type { KnowledgeExchangePolicy, LocalExchangeImport } from './exchange.ts';
export type { ExchangeDescriptor, ExchangeOffer, ExchangePin, ExchangeReceipt, ExchangeRelease } from './gateway.ts';

declare module 'cordis' {
  interface Context {
    knowledgeExchangePolicy: KnowledgeExchangePolicy<never>;
    knowledgeExchange: ReturnType<typeof knowledgeExchange<never>>;
  }
}

export default definePlugin({
  catalogScoped: true,
  inject: ['publishingDatabase', 'treeDxContentStorage', 'knowledgeExchangePolicy'],
  provides: ['knowledgeExchange'],
  migrations: ['./../../../../config/postgres/migrations/013_knowledge_exchange.sql'],
  configSchema: {
    type: 'object',
    properties: { origin: { type: 'string' }, teamId: { type: 'string' }, outboundRepository: { type: 'string' },
      fromDeployment: { const: true } },
    oneOf: [
      { properties: { origin: true }, required: ['origin'] },
      { properties: { fromDeployment: true }, required: ['fromDeployment'] },
    ],
    additionalProperties: false,
  },
  apply(ctx, value) {
    const selection = value as { origin: string; teamId?: string; outboundRepository?: string } | { fromDeployment: true };
    const deployment = 'fromDeployment' in selection ? knowledgeDeployment() : undefined;
    const config = 'fromDeployment' in selection
      ? { origin: deployment?.origin ?? 'https://api.platfolio.dev', stagingKey: deployment?.stagingKey, ...deployment?.publisher }
      : { ...selection, credential: selection.teamId ? process.env.TREESEED_PLATFOLIO_KNOWLEDGE_PUBLISHER?.trim() : undefined };
    const gateway = platfolioKnowledgeGateway(config);
    const exchange = knowledgeExchange(ctx.publishingDatabase, gateway, ctx.knowledgeExchangePolicy, ctx.treeDxContentStorage, config);
    ctx.provide('knowledgeExchange', exchange);
    if (config.teamId && ctx.treeseedMode === 'serve') ctx.effect(exchange.watch);
  },
});
