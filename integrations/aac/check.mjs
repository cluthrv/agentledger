#!/usr/bin/env node
// AgentLedger x Agent Action Capsule (AAC) compatibility check, TypeScript library.
//
// Recomputes every capsule_id in the AAC Class-1 capsule vectors
// (vectors/capsule/ in https://github.com/action-state-group/agent-action-capsule)
// using AgentLedger's own RFC 8785 canonicalizer (canonicalJson) and SHA-256,
// and compares each result with the value the corpus expects. Where the corpus
// records the exact canonical text (canonical_preimages), the canonicalizer's
// output is compared byte for byte too.
//
// Usage:
//   npm run build
//   node integrations/aac/check.mjs <path-to-agent-action-capsule-checkout> [--json out.json]
//
// It reads only local files and never touches the network.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

async function loadCanonicalJson() {
  const dist = join(repoRoot, 'dist', 'index.js');
  if (existsSync(dist)) {
    const require = createRequire(import.meta.url);
    return { fn: require(dist).canonicalJson, from: 'dist/index.js' };
  }
  // Fallback for a checkout without a build: Node 22.18+ strips TypeScript types.
  const mod = await import(join(repoRoot, 'src', 'core', 'canonical.ts'));
  return { fn: mod.canonicalJson, from: 'src/core/canonical.ts' };
}

const sha256 = (s) => createHash('sha256').update(s, 'utf8').digest('hex');

// AAC capsule_id rule: remove the top-level capsule_id and, when present in a
// local composite representation, the local-only signature and key_id fields.
function capsuleIdPreimageObject(capsule) {
  const copy = { ...capsule };
  delete copy.capsule_id;
  delete copy.signature;
  delete copy.key_id;
  return copy;
}

function gitHead(dir) {
  try {
    return execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

async function main() {
  const args = process.argv.slice(2);
  const aacRoot = args.find((a) => !a.startsWith('--'));
  const jsonIdx = args.indexOf('--json');
  const jsonOut = jsonIdx >= 0 ? args[jsonIdx + 1] : null;
  if (!aacRoot) {
    console.error('usage: node integrations/aac/check.mjs <path-to-agent-action-capsule> [--json out.json]');
    process.exit(2);
  }
  const vectorsDir = join(resolve(aacRoot), 'vectors', 'capsule');
  const { fn: canonicalJson, from } = await loadCanonicalJson();

  const cases = readdirSync(vectorsDir)
    .filter((n) => statSync(join(vectorsDir, n)).isDirectory())
    .sort();

  const tally = { cases: cases.length, ids: { pass: 0, fail: 0 }, preimages: { pass: 0, fail: 0 }, notApplicable: [] };
  const failures = [];

  for (const name of cases) {
    const input = JSON.parse(readFileSync(join(vectorsDir, name, 'input.json'), 'utf8'));
    const expected = JSON.parse(readFileSync(join(vectorsDir, name, 'expected.json'), 'utf8'));
    const preimages = expected.canonical_preimages ?? {};

    const items = Array.isArray(input.ledger)
      ? input.ledger.map((c, i) => ({
          label: `ledger[${i}]`,
          capsule: c,
          want: expected.results?.[i]?.capsule_id_recomputed ?? null,
          wantText: preimages[`ledger[${i}].capsule_id`],
        }))
      : [{ label: 'capsule', capsule: input, want: expected.capsule_id_recomputed ?? null, wantText: preimages.capsule_id }];

    for (const it of items) {
      if (typeof it.want !== 'string') {
        // The corpus expects no capsule_id: verifier-level fail-closed cases
        // (unsupported format_version or canonicalization_id, floats or unsafe
        // integers in digest material). These test a verifier, not a canonicalizer.
        tally.notApplicable.push(`${name} ${it.label}`);
        continue;
      }
      let text;
      try {
        text = canonicalJson(capsuleIdPreimageObject(it.capsule));
      } catch (e) {
        tally.ids.fail++;
        failures.push({ case: name, item: it.label, reason: `canonicalJson threw: ${e.message}` });
        continue;
      }
      if (typeof it.wantText === 'string') {
        if (text === it.wantText) tally.preimages.pass++;
        else {
          tally.preimages.fail++;
          failures.push({ case: name, item: it.label, reason: 'canonical text differs', got: text, want: it.wantText });
        }
      }
      const got = sha256(text);
      if (got === it.want) tally.ids.pass++;
      else {
        tally.ids.fail++;
        failures.push({ case: name, item: it.label, reason: 'capsule_id differs', got, want: it.want });
      }
    }
  }

  const summary = {
    implementation: 'AgentLedger TypeScript (@vluthra/agent-ledger), canonicalJson from ' + from,
    agentledger_commit: gitHead(repoRoot),
    aac_commit: gitHead(resolve(aacRoot)),
    vector_set: 'vectors/capsule',
    cases: tally.cases,
    capsule_ids: tally.ids,
    canonical_texts: tally.preimages,
    not_applicable: tally.notApplicable.length,
    failures,
  };

  console.log(`AgentLedger TypeScript vs AAC vectors/capsule @ ${summary.aac_commit.slice(0, 12)}`);
  console.log(`  cases read:        ${summary.cases}`);
  console.log(`  capsule IDs:       ${tally.ids.pass} match, ${tally.ids.fail} differ`);
  console.log(`  canonical texts:   ${tally.preimages.pass} match, ${tally.preimages.fail} differ`);
  console.log(`  no ID expected:    ${summary.not_applicable} (verifier fail-closed cases, not run)`);
  for (const f of failures) console.log(`  FAIL ${f.case} ${f.item}: ${f.reason}`);
  if (jsonOut) writeFileSync(jsonOut, JSON.stringify(summary, null, 2) + '\n');
  process.exit(failures.length ? 1 : 0);
}

main();
