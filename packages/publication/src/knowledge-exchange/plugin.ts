import { definePlugin } from '../../../sdk/src/sdk.ts';
import type {} from '../../../runtime/src/database.ts';
import type {} from '../../../runtime/src/runtime.ts';
import type {} from '../../../knowledge/src/treedx-content-storage.ts';
import { knowledgeExchange, type KnowledgeExchangePolicy } from './exchange.ts';
import { platfolioKnowledgeGateway } from './gateway.ts';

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
    properties: { origin: { type: 'string' }, teamId: { type: 'string' }, outboundRepository: { type: 'string' } },
    required: ['origin'],
    additionalProperties: false,
  },
  apply(ctx, value) {
    const config = value as { origin: string; teamId?: string; outboundRepository?: string };
    const credential = config.teamId ? process.env.TREESEED_PLATFOLIO_KNOWLEDGE_PUBLISHER?.trim() : undefined;
    const gateway = platfolioKnowledgeGateway({ origin: config.origin, teamId: config.teamId, credential });
    const exchange = knowledgeExchange(ctx.publishingDatabase, gateway, ctx.knowledgeExchangePolicy, ctx.treeDxContentStorage, config);
    ctx.provide('knowledgeExchange', exchange);
    if (config.teamId && ctx.treeseedMode === 'serve') ctx.effect(exchange.watch);
  },
});
