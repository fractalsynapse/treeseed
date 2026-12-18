// Stable read projections that can participate in a consumer's SQL statement. All
// table selection and shared columns belong to TreeSeed. Writers use service methods.
const sharedProjections = {
  workspace: '(SELECT id, name, public_reader_mode, revision FROM workspaces)',
  installation: '(SELECT workspace_id FROM installation_workspace)',
  document: '(SELECT id, workspace_id, document_type, title, team_id, visibility FROM documents)',
  edition: '(SELECT id, document_id, number, parent_version_id, author_id, created_at, content, review_visible, participant_visible FROM document_editions)',
  effectiveEdition: '(SELECT document_id, version_id, effective_at FROM effective_editions)',
  release: '(SELECT id, workspace_id, slug, version_id, publication_sequence, preview_id, payload, created_at, withdrawn_at FROM publications)',
  releaseAudit: '(SELECT id, publication_id, operation, actor_id, reason, recorded_at FROM publication_audit)',
  participantDirectory: '(SELECT id, workspace_id, display_name FROM workspace_participants)',
  authorityGrantDirectory: '(SELECT id, workspace_id, participant_id, team_id FROM authority_grants)',
  agentGrantDirectory: '(SELECT id, workspace_id, agent_id, sponsor_id FROM agent_grants)',
  identityConnectionDirectory: '(SELECT id, workspace_id, provider FROM identity_connections)',
  xmlSeries: '(SELECT id, workspace_id, profile, audience, scope, owner_id, owner_kind, head_id FROM knowledge_xml_series)',
  xmlSnapshot: '(SELECT id, workspace_id, series_id, snapshot_at, content_digest, sha256, bytes, counts, pins FROM knowledge_xml_snapshots)',
} as const;

export function readProjection(name: keyof typeof sharedProjections) {
  return sharedProjections[name];
}
