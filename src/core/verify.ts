/**
 * Verify an exported session
 *
 * Applications save sessions (session.export(), written as JSON) and check
 * them later, often in another process or by another party. This verifies such
 * a document on its own, without the AgentLedgerSession that produced it.
 *
 * It checks the document against itself: record hashes, chain linkage, the
 * Merkle root, internal consistency, and the session's start and end times
 * against its records. It does not check signatures or an
 * external anchor; the MCP demo's verifier adds those.
 */

import { ActionRecord, AuditSession, HashVersion, VerificationResult } from '../types';
import { verifyChain } from './recorder';
import { computeMerkleRoot, computeMerkleRootV2 } from './merkle';

/** The shape session.export() produces, as loaded back from JSON. */
export interface ExportedSession {
  session: AuditSession;
  records: ActionRecord[];
  /** Some writers (the MCP demo) also put the versions at the top level. */
  canonicalization?: HashVersion;
  merkle?: HashVersion;
}

/**
 * Verify a session document produced by session.export().
 *
 * The hashing version is read from the document (`session.canonicalization`
 * and `session.merkle`, or the same fields at the top level; absent means v1).
 * Mixed or unknown versions fail.
 *
 * @param doc - The exported session, for example JSON.parse of a saved file
 * @returns A VerificationResult with one entry per check
 */
export function verifyExportedSession(doc: ExportedSession): VerificationResult {
  const checks: VerificationResult['checks'] = [];
  const session = doc?.session;
  const records = Array.isArray(doc?.records) ? doc.records : null;

  if (!session || !records) {
    return {
      valid: false,
      message: 'Not an exported session: expected { session, records }.',
      checks: [{ name: 'document_shape', passed: false, detail: 'expected { session, records }' }],
    };
  }

  // 1. Hashing version, declared consistently.
  const declared = (inner?: string, outer?: string): string | null =>
    inner && outer && inner !== outer ? null : inner ?? outer ?? 'v1';
  const canonicalization = declared(session.canonicalization, doc.canonicalization);
  const merkle = declared(session.merkle, doc.merkle);
  const versionOk =
    canonicalization !== null && canonicalization === merkle && (canonicalization === 'v1' || canonicalization === 'v2');
  checks.push({
    name: 'hash_version',
    passed: versionOk,
    detail: versionOk
      ? canonicalization === 'v2'
        ? 'v2: record hashes cover every field, nested ones included'
        : 'v1: nested fields such as tool arguments are not covered by the record hash'
      : `unsupported or conflicting versions: canonicalization ${canonicalization ?? 'conflicting'}, merkle ${merkle ?? 'conflicting'}`,
  });
  const version: HashVersion = canonicalization === 'v2' ? 'v2' : 'v1';

  // 2. Record hashes and chain linkage.
  const chain = verifyChain(records, version);
  checks.push({
    name: 'hash_chain_integrity',
    passed: chain.valid,
    detail: chain.valid ? `All ${records.length} records have valid hashes and chain linkage` : chain.errors.join('; '),
  });

  // 3. The records belong to this session, and all of them are present.
  const foreign = records.findIndex((r) => r.sessionId !== session.sessionId);
  const countOk = records.length === session.recordCount && records.length > 0;
  checks.push({
    name: 'session_consistency',
    passed: foreign < 0 && countOk,
    detail:
      foreign >= 0
        ? `record ${foreign} belongs to session ${records[foreign].sessionId}, not ${session.sessionId}`
        : countOk
          ? `${records.length} record(s), as the session summary states`
          : `${records.length} record(s), but the session summary states ${session.recordCount}`,
  });

  // 4. The session header agrees with the records. The header is not hashed;
  //    record timestamps are, so a header whose times no longer enclose its
  //    records fails here.
  const header = checkHeader(session, records);
  checks.push({ name: 'session_header', passed: header === null, detail: header ?? 'start and end times enclose the records' });

  // 5. The Merkle root, when the session was sealed. A malformed stored hash
  //    is a failed check, not an error.
  if (session.merkleRoot) {
    const hashes = records.map((r) => r.hash);
    let recomputed: string | null = null;
    let problem: string | null = null;
    try {
      recomputed = version === 'v2' ? computeMerkleRootV2(hashes) : computeMerkleRoot(hashes);
    } catch (e) {
      problem = `cannot recompute the root: ${e instanceof Error ? e.message : String(e)}`;
    }
    const rootOk = problem === null && recomputed === session.merkleRoot;
    checks.push({
      name: 'merkle_root_integrity',
      passed: rootOk,
      detail: rootOk
        ? `Merkle root verified: ${session.merkleRoot.substring(0, 16)}...`
        : problem ?? `Merkle root mismatch: stored ${String(session.merkleRoot).substring(0, 16)}... vs computed ${String(recomputed).substring(0, 16)}...`,
    });
  }

  const valid = checks.every((c) => c.passed);
  return {
    valid,
    message: valid
      ? `Session ${session.sessionId} verified successfully. ${records.length} records, chain intact.`
      : `Session ${session.sessionId} verification FAILED. See checks for details.`,
    checks,
  };
}

/** Whole seconds: some writers (Salesforce) store session times to the second. */
const seconds = (iso: unknown): number | null => {
  const t = typeof iso === 'string' ? Date.parse(iso) : NaN;
  return Number.isNaN(t) ? null : Math.floor(t / 1000);
};

/**
 * Check the unhashed session header against the hashed records: its start and
 * end times must enclose them. (Its agent is not checked: a gateway session can
 * name one agent while its records name others.) Returns a problem, or null.
 */
function checkHeader(session: AuditSession, records: ActionRecord[]): string | null {
  if (records.length === 0) return null;
  const first = seconds(records[0].timestamp);
  const last = seconds(records[records.length - 1].timestamp);
  const start = seconds(session.startTime);
  if (start === null || first === null || start > first) {
    return `the session states start ${session.startTime}, after its first record (${records[0].timestamp})`;
  }
  if (session.endTime != null) {
    const end = seconds(session.endTime);
    if (end === null || last === null || end < last) {
      return `the session states end ${session.endTime}, before its last record (${records[records.length - 1].timestamp})`;
    }
  }
  return null;
}
