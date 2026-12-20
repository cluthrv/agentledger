#!/usr/bin/env node
// Record three real MCP tool calls with AgentLedger (one normal, one blocked by
// policy, one that errors), then export them as AAC capsules.
//
//   npm run build && (cd mcp-demo && npm ci)
//   node integrations/aac/run-mcp.mjs <output-dir>
//
// The output directory gets one JSON file per capsule. The run is local: the
// server is a child process, and nothing touches the network.

import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { exportCapsules } from './export.mjs';
import { fromDemo } from './sdk.mjs';

const { AgentLedgerSession, ActionType } = createRequire(import.meta.url)('../../dist/index.js');

export async function recordRun() {
  const { Client } = await fromDemo('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = await fromDemo('@modelcontextprotocol/sdk/client/stdio.js');
  const client = new Client({ name: 'agentledger-aac', version: '0.1.0' });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL('./demo-server.mjs', import.meta.url))],
  }));
  const session = new AgentLedgerSession({ agentId: 'refund-agent', canonicalization: 'v2' });
  const record = (params, output, outcome) =>
    session.record({ agentId: 'refund-agent', actionType: ActionType.TOOL_CALL, input: params, output, metadata: { outcome } });

  // The gateway: policy first, then the call, and a record whatever happens.
  async function callTool(params) {
    if (Number(params.arguments.amount) > 500) return record(params, {}, 'blocked');
    let result;
    try {
      result = await client.callTool(params);
    } catch (e) {
      return record(params, { error: e.message }, 'errored');
    }
    return record(params, result, result.isError ? 'errored' : 'executed');
  }

  try {
    await callTool({ name: 'refund_order', arguments: { orderId: 'ORD-1', amount: '149.99' } });
    await callTool({ name: 'refund_order', arguments: { orderId: 'ORD-2', amount: '9000.00' } });
    await callTool({ name: 'refund_order', arguments: { orderId: 'ORD-3', amount: '20.00' } });
  } finally {
    await client.close();
  }
  session.seal();
  return session;
}

export const EXPORT_OPTIONS = {
  operator: 'example-operator',
  developer: 'refund-agent@0.1.0',
  effectType: 'io.github.cluthrv.mcp_tool_call',
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = process.argv[2];
  if (!out) {
    console.error('usage: node integrations/aac/run-mcp.mjs <output-dir>');
    process.exit(2);
  }
  const session = await recordRun();
  if (!session.verify().valid) throw new Error('AgentLedger session does not verify');
  const capsules = exportCapsules(session.getRecords(), EXPORT_OPTIONS);
  mkdirSync(out, { recursive: true });
  capsules.forEach((c, i) => {
    const file = join(out, `${i + 1}-${c.disposition.verdict_class}.json`);
    writeFileSync(file, JSON.stringify(c, null, 2) + '\n');
    console.log(`${file}  ${c.capsule_id}`);
  });
}
