import type { PoolClient } from 'pg';
import type { Json } from '../../runtime/src/digest.ts';
import { invalidTransfer } from '../../knowledge/src/xml/transfer-format.ts';

export type PortableOwnership = { kind: 'draft' | 'reference' | 'editorial'; id: string; payload: Json };
type Query = Pick<PoolClient, 'query'>;

export async function captureOwnedPublishing(db: Query) {
  const { rows } = await db.query<PortableOwnership>(`
    SELECT 'draft' AS kind,d.id::text AS id,(to_jsonb(d)-'owner_id') || jsonb_build_object('owner',lower(u.email)) AS payload
    FROM publishing_book_drafts d JOIN tree_users u ON u.id=d.owner_id
    UNION ALL
    SELECT 'reference',r.id::text,(to_jsonb(r)-'owner_id') || jsonb_build_object('owner',lower(u.email))
    FROM publishing_research_references r JOIN tree_users u ON u.id=r.owner_id
    UNION ALL
    SELECT 'editorial',r.edition_id,(to_jsonb(r)-ARRAY['reviewer_id','requester_id']) ||
      jsonb_build_object('reviewer',lower(v.email),'requester',lower(q.email),'findings',
        COALESCE((SELECT jsonb_agg(to_jsonb(f) ORDER BY f.recorded_at,f.id)
          FROM publishing_editorial_findings f WHERE f.edition_id=r.edition_id),'[]'::jsonb))
    FROM publishing_editorial_reviews r JOIN tree_users v ON v.id=r.reviewer_id JOIN tree_users q ON q.id=r.requester_id
    UNION ALL SELECT kind,id,payload FROM publishing_restored_ownership
    ORDER BY 1,2`);
  return rows;
}

export async function stageOwnedPublishing(db: Query, entries: PortableOwnership[]) {
  for (const entry of entries) {
    const data = entry.payload as Record<string, Json>;
    const email = (value: Json) => typeof value === 'string' && value === value.toLowerCase() && value.includes('@') && value.length <= 320;
    if (!data || typeof data !== 'object' || (entry.kind === 'editorial' ?
      data.edition_id !== entry.id || !email(data.reviewer) || !email(data.requester) || !Array.isArray(data.findings) :
      data.id !== entry.id || !email(data.owner))) throw invalidTransfer('An archived participant record has invalid ownership.');
  }
  await db.query(`INSERT INTO publishing_restored_ownership (kind,id,payload)
    SELECT kind,id,payload FROM jsonb_populate_recordset(NULL::publishing_restored_ownership,$1)`, [JSON.stringify(entries)]);
  const { rowCount } = await db.query(`SELECT 1 FROM publishing_restored_ownership r WHERE
    (r.kind='draft' AND (NOT EXISTS(SELECT 1 FROM tree_groups WHERE id::text=r.payload->>'group_id')
      OR (r.payload->>'book_id' IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM documents b JOIN document_editions e ON e.document_id=b.id
        WHERE b.id=r.payload->>'book_id' AND b.team_id=r.payload->>'group_id' AND e.id=r.payload->>'base_id'))))
    OR (r.kind='editorial' AND NOT EXISTS(SELECT 1 FROM document_editions WHERE id=r.id))
    LIMIT 1`);
  if (rowCount) throw invalidTransfer('An archived draft or review has a broken reference.');
}

export async function claimRestoredPublishing(db: Query) {
  await db.query(`WITH verified AS (
    SELECT lower(email) address,min(id) id FROM tree_users GROUP BY lower(email) HAVING count(*)=1
  ), candidates AS (
    SELECT r.id,v.id AS owner,r.payload,b.group_id FROM publishing_restored_ownership r
    JOIN verified v ON v.address=r.payload->>'owner'
    CROSS JOIN LATERAL jsonb_populate_record(NULL::publishing_book_drafts,r.payload) b
    JOIN tree_users u ON u.id=v.id
    WHERE r.kind='draft' AND (u.administrator OR EXISTS(
      SELECT 1 FROM tree_members m WHERE m.group_id=b.group_id AND m.user_id=u.id AND m.role IN ('editor','publisher')))
  ), claimed AS (
    INSERT INTO publishing_book_drafts (id,owner_id,group_id,book_id,base_id,base_number,related_id,revision,outline,saved,updated_at)
    SELECT d.id,c.owner,d.group_id,d.book_id,d.base_id,d.base_number,d.related_id,d.revision,d.outline,d.saved,d.updated_at
    FROM candidates c CROSS JOIN LATERAL jsonb_populate_record(NULL::publishing_book_drafts,c.payload) d
    ON CONFLICT DO NOTHING RETURNING id
  ) DELETE FROM publishing_restored_ownership o USING claimed c WHERE o.kind='draft' AND o.id=c.id::text`);
  await db.query(`WITH verified AS (
    SELECT lower(email) address,min(id) id FROM tree_users GROUP BY lower(email) HAVING count(*)=1
  ), claimed AS (
    INSERT INTO publishing_research_references (id,owner_id,locator_key,book_id,edition_id,slug,release_id,section,created_at)
    SELECT p.id,v.id,p.locator_key,p.book_id,p.edition_id,p.slug,p.release_id,p.section,p.created_at
    FROM publishing_restored_ownership r JOIN verified v ON v.address=r.payload->>'owner'
    CROSS JOIN LATERAL jsonb_populate_record(NULL::publishing_research_references,r.payload) p WHERE r.kind='reference'
    ON CONFLICT DO NOTHING RETURNING id
  ) DELETE FROM publishing_restored_ownership o USING claimed c WHERE o.kind='reference' AND o.id=c.id::text`);
  await db.query(`WITH verified AS (
    SELECT lower(email) address,min(id) id FROM tree_users GROUP BY lower(email) HAVING count(*)=1
  ), candidates AS (
    SELECT o.*,v.id AS reviewer,q.id AS requester FROM publishing_restored_ownership o
    JOIN verified v ON v.address=o.payload->>'reviewer' JOIN verified q ON q.address=o.payload->>'requester'
    JOIN document_editions e ON e.id=o.id JOIN documents b ON b.id=e.document_id
    JOIN tree_users ru ON ru.id=v.id JOIN tree_users qu ON qu.id=q.id
    WHERE o.kind='editorial' AND (ru.administrator OR EXISTS (SELECT 1 FROM tree_members m WHERE m.user_id=ru.id AND m.group_id::text=b.team_id))
      AND (qu.administrator OR EXISTS (SELECT 1 FROM tree_members m WHERE m.user_id=qu.id AND m.group_id::text=b.team_id
        AND m.role IN ('editor','publisher')))
  ), claimed AS (
    INSERT INTO publishing_editorial_reviews (edition_id,reviewer_id,requester_id,assignment_id,revision,status,note,decided_at)
    SELECT c.id,c.reviewer,c.requester,r.assignment_id,r.revision,r.status,r.note,r.decided_at
    FROM candidates c CROSS JOIN LATERAL jsonb_populate_record(NULL::publishing_editorial_reviews,c.payload) r
    ON CONFLICT DO NOTHING RETURNING edition_id,assignment_id,status,reviewer_id,requester_id
  ), findings AS (
    INSERT INTO publishing_editorial_findings (id,edition_id,section,quote,body,author_id,author_name,kind,recorded_at)
    SELECT f.id,c.edition_id,f.section,f.quote,f.body,f.author_id,f.author_name,f.kind,f.recorded_at
    FROM claimed c JOIN candidates p ON p.id=c.edition_id
    CROSS JOIN LATERAL jsonb_populate_recordset(NULL::publishing_editorial_findings,p.payload->'findings') f
  ), tasks AS (
    INSERT INTO publishing_editorial_tasks (id,edition_id,recipient_id,kind)
    SELECT CASE WHEN c.status='pending' THEN c.assignment_id ELSE gen_random_uuid() END,c.edition_id,
      CASE WHEN c.status='pending' THEN c.reviewer_id ELSE c.requester_id END,
      CASE WHEN c.status='pending' THEN 'assigned' ELSE 'changes-requested' END
    FROM claimed c WHERE c.status<>'approved'
  ) DELETE FROM publishing_restored_ownership o USING claimed c WHERE o.kind='editorial' AND o.id=c.edition_id`);
}
