import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { main } from '../cli';
import { AgentLedgerSession } from '../core/session';
import { ActionType } from '../types';

function exportedSession(): Record<string, unknown> {
  const session = new AgentLedgerSession({ agentId: 'cli-test', canonicalization: 'v2' });
  session.record({
    agentId: 'cli-test',
    actionType: ActionType.DECISION,
    input: { context: 'Priority High' },
    output: { result: 'Escalate' },
    reasoning: 'Meets the criteria.',
  });
  session.seal();
  return JSON.parse(JSON.stringify(session.export()));
}

function write(doc: unknown): string {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'agentledger-cli-')), 'session.json');
  fs.writeFileSync(file, JSON.stringify(doc));
  return file;
}

describe('agent-ledger verify', () => {
  it('exits 0 for an intact session', () => {
    const lines: string[] = [];
    expect(main(['verify', write(exportedSession())], (l) => lines.push(l))).toBe(0);
    expect(lines[0]).toMatch(/VERIFIED$/);
  });

  it('exits 1 for a tampered session and names the failing check', () => {
    const doc = exportedSession() as { records: Array<{ reasoning: string }> };
    doc.records[0].reasoning += '.';
    const lines: string[] = [];
    expect(main(['verify', write(doc)], (l) => lines.push(l))).toBe(1);
    expect(lines.join('\n')).toMatch(/FAIL hash_chain_integrity/);
  });

  it('notes records exported without hidden values', () => {
    const doc = { ...exportedSession(), salesforce: { runName: 'AAS-0001', hiddenFields: [{ sequenceNumber: 0 }] } };
    const lines: string[] = [];
    main(['verify', write(doc)], (l) => lines.push(l));
    expect(lines[0]).toContain('(AAS-0001)');
    expect(lines.join('\n')).toMatch(/1 record\(s\) were exported without values/);
  });

  it('exits 1 for an unreadable file and 2 without arguments', () => {
    expect(main(['verify', path.join(os.tmpdir(), 'no-such-agentledger-file.json')], () => undefined)).toBe(1);
    expect(main([], () => undefined)).toBe(2);
  });
});
