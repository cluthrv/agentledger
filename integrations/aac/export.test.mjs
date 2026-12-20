// node --test integrations/aac/export.test.mjs   (needs the build and mcp-demo's dependencies)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exportCapsules, jsonDigest } from './export.mjs';
import { EXPORT_OPTIONS, recordRun } from './run-mcp.mjs';

const session = await recordRun();
const records = session.getRecords();
const capsules = exportCapsules(records, EXPORT_OPTIONS);

test('a real MCP run gives one normal, one blocked and one errored capsule, chained', () => {
  assert.equal(session.verify().valid, true);
  assert.deepEqual(capsules.map((c) => c.disposition.verdict_class), ['executed', 'blocked', 'errored']);
  assert.deepEqual(capsules.map((c) => c.effect?.status), ['confirmed', undefined, 'dispatched']);
  assert.equal(capsules[0].chain, undefined);
  assert.equal(capsules[1].chain.parent_capsule_id, capsules[0].capsule_id);
  assert.equal(capsules[2].chain.parent_capsule_id, capsules[1].capsule_id);
  assert.equal(capsules[2].effect.response_digest, undefined);
});

test('no session identifier, record hash or payload text enters a capsule', () => {
  const text = JSON.stringify(capsules);
  const id = session.getSessionId();
  for (const s of [id, jsonDigest(id), 'sessionId', 'ORD-1', '149.99', 'payment processor', ...records.map((r) => r.hash)]) {
    assert.equal(text.includes(s), false, s);
  }
});

test('exporting does not depend on the session identifier', () => {
  const other = records.map((r) => ({ ...r, sessionId: 'another-session', hash: 'x', previousHash: 'y' }));
  assert.deepEqual(exportCapsules(other, EXPORT_OPTIONS), capsules);
});

test('values AAC bars from digest material are refused, not rewritten', () => {
  let deep = [];
  for (let i = 1; i < 128; i++) deep = [deep];
  assert.match(jsonDigest(deep), /^[0-9a-f]{64}$/);
  for (const [value, message] of [
    [{ price: 149.99 }, /\$\.price: fractional/],
    [{ n: 2 ** 53 }, /safe range/],
    [{ s: '\ud800' }, /lone surrogate/],
    [{ '\ud800': 1 }, /member name/],
    [[deep], /128 levels/],
  ]) assert.throws(() => jsonDigest(value), message);
});

test('a record with no known outcome is refused', () => {
  for (const outcome of [undefined, 'ok', 'constructor']) {
    assert.throws(() => exportCapsules([{ ...records[0], metadata: { outcome } }], EXPORT_OPTIONS), /no known outcome/);
  }
});
