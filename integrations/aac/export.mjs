// Export AgentLedger tool-call records as Agent Action Capsules (AAC), format 4.
//
// Allow-list: only the members built below enter a capsule. Session identifiers
// never do, in clear or as a digest (AAC draft, Data-Admission Tiers): not
// sessionId, not the record hashes (they commit to sessionId), not metadata and
// not reasoning. Tool arguments and results enter as digests only.
//
// Payloads are digested as recorded. A payload AAC does not allow in digest
// material (a fractional number, an integer outside the safe range, a lone
// surrogate, nesting past 128 levels) is refused, never rewritten.

import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';

const { canonicalJson } = createRequire(import.meta.url)('../../dist/index.js');

const MAX_DEPTH = 128;
const sha256 = (s) => createHash('sha256').update(s, 'utf8').digest('hex');

function assertDigestible(value, path = '$', depth = 0) {
  if (typeof value === 'string') {
    if (!value.isWellFormed()) throw new Error(`${path}: lone surrogate`);
  } else if (typeof value === 'number') {
    if (!Number.isInteger(value)) throw new Error(`${path}: fractional number; AAC requires a decimal string`);
    if (!Number.isSafeInteger(value)) throw new Error(`${path}: integer outside the safe range; AAC requires a decimal string`);
  } else if (value !== null && typeof value === 'object') {
    if (depth >= MAX_DEPTH) throw new Error(`${path}: nested more than ${MAX_DEPTH} levels`);
    for (const [k, v] of Object.entries(value)) {
      if (!k.isWellFormed()) throw new Error(`${path}: lone surrogate in a member name`);
      assertDigestible(v, `${path}.${k}`, depth + 1);
    }
  }
}

/** AAC JSON digest: SHA-256 over the RFC 8785 text, for values AAC allows. */
export function jsonDigest(value) {
  assertDigestible(value);
  return sha256(canonicalJson(value));
}

// What each recorded outcome says in AAC terms. The gateway's policy decides
// every call, so approver is "policy" and no human is claimed. The gateway sees
// the server's report, not the effect itself, so the grade is runtime_claimed.
const OUTCOMES = {
  executed: (r) => ({
    decision: 'accept',
    effect_mode: 'confirmed',
    effect: { status: 'confirmed', request_digest: jsonDigest(r.input), response_digest: jsonDigest(r.output) },
  }),
  blocked: () => ({ decision: 'reject', effect_mode: 'not_applicable' }),
  errored: (r) => ({
    decision: 'accept',
    effect_mode: 'dispatched_unconfirmed',
    effect: { status: 'dispatched', request_digest: jsonDigest(r.input) },
  }),
};

/**
 * Turn v2 tool-call records into a chained list of capsules.
 * Each record's metadata.outcome must be "executed", "blocked" or "errored".
 */
export function exportCapsules(records, { operator, developer, effectType }) {
  const capsules = [];
  for (const r of records) {
    if (r.actionType !== 'tool_call') throw new Error(`record ${r.sequenceNumber}: not a tool call`);
    const outcome = r.metadata?.outcome;
    if (!Object.hasOwn(OUTCOMES, outcome ?? '')) throw new Error(`record ${r.sequenceNumber}: no known outcome`);
    const o = OUTCOMES[outcome](r);
    const parent = capsules.at(-1);
    const capsule = {
      spec_version: 'draft-mih-scitt-agent-action-capsule-05', // the value -07 still requires
      format_version: '4',
      canonicalization_id: 'jcs',
      action_id: r.id, // a random UUID per record, not derived from the session
      action_type: 'decide',
      operator,
      developer,
      timestamp: r.timestamp,
      disposition: { decision: o.decision, approver: 'policy', human_disposed: false, verdict_class: outcome },
      assurance: {
        attestation_mode: 'self_attested',
        effect_mode: o.effect_mode,
        ledger_mode: parent ? 'chained' : 'standalone',
      },
      ...(o.effect && { effect: { type: effectType, effect_attestation: 'runtime_claimed', ...o.effect } }),
      ...(parent && { chain: { parent_capsule_id: parent.capsule_id, relation: 'follows' } }),
    };
    capsules.push({ ...capsule, capsule_id: jsonDigest(capsule) });
  }
  return capsules;
}
