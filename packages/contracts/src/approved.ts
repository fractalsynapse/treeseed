import { loadContracts as composeContracts, mcpEndpoint } from '../../platform/src/contracts.ts';
import { readApprovedFile } from './files.ts';

export { compileSchema, type SiteRoute } from '../../platform/src/contracts.ts';
export const mcpPath = mcpEndpoint(readApprovedFile);

export function loadContracts() {
  return composeContracts(readApprovedFile);
}

export type ApprovedContracts = ReturnType<typeof loadContracts>;
