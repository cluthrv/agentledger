#!/usr/bin/env node
/**
 * agent-ledger command line
 *
 *   npx @vluthra/agent-ledger verify session.json [more.json ...]
 *
 * Verifies exported sessions (session.export(), the MCP demo gateway, or
 * AgentLedger for Agentforce's Export) on their own: record hashes, chain
 * linkage, session consistency, the session header and the Merkle root. Exits 0 when every file
 * verifies, 1 when one does not, 2 on a usage error.
 */

import * as fs from 'fs';
import { verifyExportedSession, ExportedSession } from './core/verify';

const NOTE =
  "  note: the hashes cover every record and the seal; the session's agent, status, mode, platform and policy, and any export wrapper (such as salesforce), are labels and are not covered.";

const USAGE = 'usage: agent-ledger verify <session.json> [more.json ...]';

/** Runs the command; returns the exit code. Output goes through `print`. */
export function main(argv: string[], print: (line: string) => void = console.log): number {
  const [command, ...files] = argv;
  if (command !== 'verify' || files.length === 0) {
    print(USAGE);
    return 2;
  }
  let failed = 0;
  for (const file of files) {
    let doc: ExportedSession & { salesforce?: { runName?: string; hiddenFields?: unknown[] } };
    try {
      doc = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (e) {
      print(`${file}: cannot read: ${(e as Error).message}`);
      failed++;
      continue;
    }
    let result: ReturnType<typeof verifyExportedSession>;
    try {
      result = verifyExportedSession(doc);
    } catch (e) {
      // A malformed document is a failed verification, never a crash.
      result = { valid: false, message: 'cannot verify', checks: [{ name: 'document_shape', passed: false, detail: (e as Error).message }] };
    }
    const label = doc?.salesforce?.runName ? `${file} (${doc.salesforce.runName})` : file;
    print(`${label}: ${result.valid ? 'VERIFIED' : 'FAILED'}`);
    for (const check of result.checks) {
      print(`  ${check.passed ? 'ok  ' : 'FAIL'} ${check.name}: ${check.detail}`);
    }
    const hidden = Array.isArray(doc?.salesforce?.hiddenFields) ? doc.salesforce.hiddenFields.length : 0;
    if (hidden > 0) {
      print(`  note: ${hidden} record(s) were exported without values the exporting user could not read; they cannot verify.`);
    }
    print(NOTE);
    if (!result.valid) failed++;
  }
  return failed > 0 ? 1 : 0;
}

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}
