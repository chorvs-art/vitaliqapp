/** Resolving interpretation reference IDs to the Task 04 curated library, for the Evidence route. */
import { REFERENCE_IDS, REFERENCES, type EvidenceReference, type ReferenceId } from './interpretation/references';

/**
 * Accepts the raw `ids` route parameter ("R01,R02", or an array of them) and returns the valid
 * IDs in their first-seen order. Unknown or malformed IDs are dropped.
 */
export function resolveReferenceIds(raw: string | readonly string[] | undefined | null): ReferenceId[] {
  const parts = (Array.isArray(raw) ? raw.join(',') : typeof raw === 'string' ? raw : '').split(',').map((s) => s.trim().toUpperCase());
  const out: ReferenceId[] = [];
  for (const p of parts) {
    if ((REFERENCE_IDS as string[]).includes(p) && !out.includes(p as ReferenceId)) out.push(p as ReferenceId);
  }
  return out;
}

export function referencesFor(ids: readonly ReferenceId[]): EvidenceReference[] {
  return ids.map((id) => REFERENCES[id]);
}

/** Router target for an interpretation's references. */
export function evidenceHref(ids: readonly ReferenceId[]) {
  return { pathname: '/evidence' as const, params: { ids: ids.join(',') } };
}
