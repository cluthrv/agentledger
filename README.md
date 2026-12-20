# AgentLedger

Tamper-evident audit trails for AI agent operations.

AgentLedger creates tamper-evident records of what AI agents do. It uses SHA-256 hash chains and Merkle trees so that any change to a recorded action after the fact becomes cryptographically detectable.

## Implementations and a reference demo

This repository contains the TypeScript library, its Python port and a runnable MCP demo. The Salesforce implementation, AgentLedger for Agentforce, lives in its own repository:

| Implementation              | Location                     | Install                                                            |
| --------------------------- | ---------------------------- | ------------------------------------------------------------------ |
| **TypeScript core library** | `src/` (this README)         | `npm install @vluthra/agent-ledger`                                |
| **Python SDK**              | [`python/`](python/)         | `pip install vluthra-agent-ledger` (import `agentledger`)         |
| **Salesforce / Agentforce** | [agentledger-salesforce](https://github.com/cluthrv/agentledger-salesforce) | Unlocked package, see its README |
| **MCP gateway demo**        | [`mcp-demo/`](mcp-demo/)     | See [mcp-demo/README.md](mcp-demo/README.md)                       |

The TypeScript library is platform-agnostic and works with any agent framework. AgentLedger for Agentforce is a native activity log for Agentforce agents: recorded record actions, a record-page timeline, a change detector and optional tamper evidence. It uses the same v2 hashing, so a run exported from Salesforce verifies with `npx @vluthra/agent-ledger verify` or `python -m agentledger verify`.

The MCP demo is a runnable reference that captures tool calls at the client boundary across five MCP servers, seals the session, and anchors the Merkle root to a public test network. It shows the same hashing and sealing model applied at the MCP `tools/call` boundary, with external anchoring on top.

## The problem

AI agents in enterprise platforms make decisions and take actions autonomously. Existing audit mechanisms capture what changed but not why the agent decided to change it, and conventional logs are ordinary mutable data. Nothing about them establishes that they have not been altered since they were written.

AgentLedger addresses that with:

- **Hash-chained action records.** Every recorded action is cryptographically linked to the previous one. Modify a record and the chain breaks.
- **Merkle tree verification.** A single root hash represents an entire agent session. Verify any individual action against the root in O(log n) without accessing all records.
- **Session sealing.** When a session ends, the Merkle root is computed and becomes a cryptographic commitment to the recorded sequence of events.

## What it does and does not cover

AgentLedger verifies the integrity of the records submitted to it. Being precise about the boundary matters:

- It detects changes to recorded actions after sealing. It does not prove that the agent recorded every action that occurred.
- It protects recorded values after they are written. It does not independently confirm that those values match the underlying operation.
- Verification reflects the current state of the records against the sealed fingerprint. It does not provide a continuous chain of custody on its own.
- Because records and fingerprint can live in the same boundary, stronger assurance against a privileged actor rewriting both comes from anchoring the fingerprint to an independent, externally controlled location.
- The MCP demo captures every tool call routed through the gateway boundary. That is a real guarantee for calls on that path, but it does not prove an agent had no other path outside the gateway.
- It supports traceability and evidence integrity. It does not determine regulatory compliance.

## Installation

```bash
npm install @vluthra/agent-ledger
```

Version 0.3.2 keeps fields named `__proto__` in the v2 hash (the TypeScript library dropped them when nested, so a change to one went undetected). Version 0.3.1 checks the session's start and end times against its records, reports a malformed hash as a failed check instead of an error, and says which parts of a file the hashes do not cover ([SIGNING.md](SIGNING.md#what-an-exported-sessions-hashes-cover)). Version 0.3.0 adds the `agent-ledger verify` command. Version 0.2.0 added v2 hashing, which covers nested fields such as tool arguments (0.1.x did not), and `verifyExportedSession` for checking saved sessions. To use the latest code from source instead:

```bash
git clone https://github.com/cluthrv/agentledger.git
cd agentledger
npm install
npm run build
```

Then point your project at the build, either with `npm link`:

```bash
npm link                                  # in the agentledger folder
npm link @vluthra/agent-ledger            # in your project
```

or with a `file:` dependency in your project's `package.json`, as the MCP demo does:

```json
"dependencies": { "@vluthra/agent-ledger": "file:../agentledger" }
```

## Quick start

```typescript
import { AgentLedgerSession, ActionType } from "@vluthra/agent-ledger";

// 1. Create an audit session
const session = new AgentLedgerSession({
  agentId: "pricing-agent",
  platform: "salesforce",
  initiator: "quote-workflow",
});

// 2. Record agent actions
session.record({
  agentId: "pricing-agent",
  actionType: ActionType.QUERY,
  input: { query: "Get account tier for account ACC-100" },
  output: { tier: "Gold", discountPct: 15 },
  reasoning: "Queried account master for classification",
});

session.record({
  agentId: "pricing-agent",
  actionType: ActionType.CALCULATION,
  input: { basePrice: 200, discountPct: 15 },
  output: { finalPrice: 170 },
  reasoning: "Applied Gold tier discount to base price",
});

session.record({
  agentId: "pricing-agent",
  actionType: ActionType.CREATE,
  input: { accountId: "ACC-100", price: 170 },
  output: { quoteId: "Q-5678", status: "draft" },
  reasoning: "Generated draft quote with validated pricing",
});

// 3. Seal the session (computes Merkle root)
const sealed = session.seal();
console.log(`Session sealed. Merkle root: ${sealed.merkleRoot}`);

// 4. Verify the entire session
const result = session.verify();
console.log(`Verification: ${result.valid ? "PASSED" : "FAILED"}`);

// 5. Generate a proof for a specific action
const proof = session.proveRecord(1); // the calculation step
console.log(`Proof valid: ${session.verifyProof(proof!)}`);
```

## How it works

### Hash chaining

Each Action Record's SHA-256 hash includes the hash of the previous record, creating an append-only chain:

```text
Record 0: hash(content0 + null)         -> H0
Record 1: hash(content1 + H0)           -> H1
Record 2: hash(content2 + H1)           -> H2
```

If a record is modified after creation, its hash changes, which breaks the link to the next record. The modification is detectable on verification.

### Merkle trees

When a session is sealed, the record hashes are organized into a binary Merkle tree:

```text
          Root Hash
         /        \
      H(0,1)     H(2,3)
      /    \      /    \
    H(0)  H(1)  H(2)  H(3)
```

The root hash is a single fingerprint for the entire session. A Merkle proof allows verification of any single record against the root in O(log n) operations, without needing access to all other records.

### External anchoring (MCP demo)

The core library produces the sealed Merkle root. The MCP demo takes the next step: it anchors that root to an independent, externally controlled location so the fingerprint cannot be silently rewritten along with the records. The demo anchors to Arbitrum Sepolia, a public test network, and only the 32-byte Merkle root leaves the boundary. The underlying records and recorded rationale stay inside. Anchoring is pluggable: a transparency log or a trusted timestamping service can serve the same purpose. See [`mcp-demo/`](mcp-demo/).

The demo's verifier reads the anchored root from the chain itself, keyed by session id and a pinned gateway address, rather than trusting the copy cached in the session file. The gateway also signs every receipt (Ed25519), signs a checkpoint of the running root every few records, and returns each receipt to the caller in the MCP result's `_meta`. One demo server (the credit bureau) signs its own results, so a record carries evidence from both sides of the `tools/call`. The receipt format is specified as a third-party MCP extension, [`io.github.cluthrv/receipts`](docs/extensions/receipts/README.md), with test vectors and an independent checker.

### Hashing versions (v2)

Version 0.2.0 adds v2 hashing. A v2 record hash is SHA-256 over canonical JSON (RFC 8785) of every field, so nested values such as a tool call's arguments are covered; the v1 hash skipped nested keys. v2 also uses an RFC 6962 style Merkle tree (domain-separated leaves and nodes, odd node carried up). v1 stays the default for `AgentLedgerSession` so existing sessions keep verifying; opt in with `new AgentLedgerSession({ agentId, canonicalization: 'v2' })`. The MCP demo records every new session with v2 and writes `"canonicalization": "v2"` and `"merkle": "v2"` into the session file. The exact hashing, signing and anchoring rules are in [SIGNING.md](SIGNING.md).

The v2 canonicalizer is checked against the [Agent Action Capsule](https://github.com/action-state-group/agent-action-capsule) conformance vectors: both the TypeScript library and the Python SDK reproduce all 169 capsule IDs expected by its `vectors/capsule/` set at commit `4405e8ec7b24`. See [integrations/aac](integrations/aac/).

## API reference

### AgentLedgerSession

The primary interface for creating and managing audit sessions.

#### Constructor

```typescript
new AgentLedgerSession(options: SessionOptions)
```

| Option      | Type                      | Required | Description                               |
| ----------- | ------------------------- | -------- | ----------------------------------------- |
| `agentId`   | `string`                  | Yes      | Identifier for the AI agent               |
| `initiator` | `string`                  | No       | Who or what started this session          |
| `platform`  | `string`                  | No       | Platform identifier (e.g. `'salesforce'`) |
| `metadata`  | `Record<string, unknown>` | No       | Arbitrary session-level metadata          |
| `canonicalization` | `'v1' \| 'v2'`    | No       | Hashing version (default `'v1'`; see [Hashing versions](#hashing-versions-v2)) |

#### Methods

| Method               | Returns                     | Description                            |
| -------------------- | --------------------------- | -------------------------------------- |
| `record(input)`      | `ActionRecord`              | Record an agent action and chain it (returns a copy) |
| `seal()`             | `AuditSession`              | Seal the session with a Merkle root    |
| `verify()`           | `VerificationResult`        | Verify chain and Merkle root integrity |
| `proveRecord(index)` | `MerkleProof \| null`       | Generate a Merkle proof for one record |
| `verifyProof(proof)` | `boolean`                   | Verify a Merkle proof                  |
| `getRecord(index)`   | `ActionRecord \| undefined` | Get a specific record (copy)           |
| `getRecords()`       | `ActionRecord[]`            | Get all records (copies)               |
| `export()`           | `{ session, records }`      | Export complete session data           |

`record()` copies `input`, `output` and `metadata` and reduces them to plain JSON, the way `JSON.stringify` would: a `Date` becomes its ISO string, `undefined` members are dropped, and `toJSON()` is honored. The record therefore holds exactly what a saved file will hold, and changing your own objects after recording doesn't change it. Records the session returns are copies too. Under v2, `NaN`, `Infinity`, `BigInt` and circular references are rejected with an error naming where they occur.

### Verifying a saved session

Sessions are usually saved and checked later, often by someone else. `verifyExportedSession` checks a document produced by `session.export()` on its own:

```typescript
import fs from "node:fs";
import { verifyExportedSession } from "@vluthra/agent-ledger";

// When the run ends
fs.writeFileSync("session.json", JSON.stringify(session.export()));

// Later, anywhere
const result = verifyExportedSession(JSON.parse(fs.readFileSync("session.json", "utf8")));
console.log(result.valid ? "VERIFIED" : "FAILED", result.checks);
```

It reads the hashing version from the document and checks record hashes, chain linkage, that every record belongs to the session and none is missing, and the Merkle root. It checks the document against itself. Proof that the document is the original needs an external anchor and signatures, as the [MCP demo](mcp-demo/) shows.

The same check from the command line, without writing code:

```bash
npx @vluthra/agent-ledger verify session.json
```

It prints each check and exits 0 when every file verifies, 1 when one does not. It also verifies runs exported from Salesforce with [AgentLedger for Agentforce](https://github.com/cluthrv/agentledger-salesforce)'s Export button. Action types are checked as the text recorded, so platform-specific types such as Salesforce's `Data_Change` verify too.

### Action types

```typescript
enum ActionType {
  QUERY        // Agent reads or retrieves data
  UPDATE       // Agent modifies existing records
  CREATE       // Agent creates new records
  DELETE       // Agent removes records
  DECISION     // Agent makes a decision or selects a path
  ESCALATION   // Agent escalates to a human operator
  TOOL_CALL    // Agent invokes an external tool or API
  CALCULATION  // Agent performs a calculation
  VALIDATION   // Agent validates data against rules
}
```

### Low-level utilities

For advanced use cases, the individual components are exported:

```typescript
import {
  sha256,
  hashActionRecord,
  combineHashes,
  createActionRecord,
  verifyActionRecord,
  verifyChain,
  buildMerkleTree,
  computeMerkleRoot,
  generateMerkleProof,
  verifyMerkleProof,
  // v2
  canonicalJson,
  toJSONValue,
  hashActionRecordV2,
  computeMerkleRootV2,
  generateMerkleProofV2,
  verifyMerkleProofV2,
} from "@vluthra/agent-ledger";
```

## Use cases

- **B2B commerce:** record AI agents that modify pricing, generate quotes, or update product catalogs
- **CRM:** track AI agents that update customer records, route cases, or make recommendations
- **CPQ:** record AI agents that configure products, calculate pricing, or apply discount rules
- **Governance and audit:** provide a verifiable record of agent decisions for later review
- **Incident response:** reconstruct what an agent recorded when investigating an issue

## Design principles

- **Zero external dependencies.** The core library uses only the Node.js built-in `crypto` module.
- **Platform-agnostic.** Works with any AI agent framework, including LangChain, CrewAI, Salesforce Agentforce, and custom agents.
- **Deterministic hashing.** Identical inputs always produce identical hashes regardless of object property ordering.
- **Tamper-evident by design.** Once a record is created, any change to it becomes detectable on verification.

## Development

```bash
# Install dependencies
npm install

# Run tests
npm test

# Run tests with coverage
npm run test:coverage

# Install the packed library into a fresh project and use it as an app would
npm run test:package

# Build
npm run build
```

## Roadmap

- [x] Salesforce-native implementation: [AgentLedger for Agentforce](https://github.com/cluthrv/agentledger-salesforce)
- [x] MCP gateway demo with boundary capture across multiple servers (see [`mcp-demo/`](mcp-demo/))
- [x] External anchoring of the sealed fingerprint to an independent ledger (demonstrated in `mcp-demo/`, anchored to Arbitrum Sepolia)
- [x] Python SDK on PyPI: [`vluthra-agent-ledger`](https://pypi.org/project/vluthra-agent-ledger/) (see [`python/`](python/))
- [x] Signed tool-call receipts specified as an MCP extension (see [`docs/extensions/receipts/`](docs/extensions/receipts/README.md))
- [ ] REST verification API with OpenAPI spec
- [ ] Storage adapters (PostgreSQL, DynamoDB)
- [x] Command-line verification: `npx @vluthra/agent-ledger verify` and `python -m agentledger verify`
- [ ] Reconciliation against operational telemetry for completeness beyond the boundary

## License

MIT. See [LICENSE](LICENSE).

## Author

Vikas Luthra, enterprise solution architect.
