import { defineOperations, definePlugin } from '../../../sdk/src/sdk.ts';
import type { OperationInput } from '../../../runtime/src/operations.ts';

export type XmlImportPolicy<Proof, Principal> = {
  revisionHeader: string;
  unavailable(): Error;
  readProof(input: OperationInput): Promise<Proof | null>;
  writeProof(input: OperationInput): Promise<Proof>;
  stage(proof: Proof, revision: number, key: string, source: ReadableStream<Uint8Array>): unknown;
  read(proof: Proof, id: string): unknown;
  commit(proof: Proof, id: string, key: string, body: unknown, input: OperationInput, principal: Principal | null): unknown;
  receipt(proof: Proof | null, id: string, principal: Principal | null): unknown;
};

declare module 'cordis' {
  interface Context { xmlImportPolicy: XmlImportPolicy<never, never>; }
}

export default definePlugin({
  catalogScoped: true,
  inject: ['xmlImportPolicy'],
  operations: defineOperations<never>()(ctx => ctx.xmlImportPolicy, {
    stageKnowledgeXmlImport: policy => async input => policy.stage(await policy.writeProof(input),
      Number(input.header[policy.revisionHeader]), String(input.header['Idempotency-Key']), input.body as ReadableStream<Uint8Array>),
    getKnowledgeXmlImport: policy => async input => {
      const proof = await policy.readProof(input);
      if (!proof) throw policy.unavailable();
      return policy.read(proof, String(input.path.importId));
    },
    commitKnowledgeXmlImport: policy => async (input, principal) => policy.commit(await policy.writeProof(input),
      String(input.path.importId), String(input.header['Idempotency-Key']), input.body, input, principal),
    getKnowledgeXmlImportReceipt: policy => async (input, principal) =>
      policy.receipt(await policy.readProof(input), String(input.path.importId), principal),
  }),
});
