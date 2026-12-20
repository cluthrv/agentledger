# Agent Action Capsule check and export

[Agent Action Capsule](https://github.com/action-state-group/agent-action-capsule) (AAC) is an open
record format for agent actions, specified in the IETF Internet-Draft
`draft-mih-scitt-agent-action-capsule`. A capsule's ID is SHA-256 over the RFC 8785 (JCS) text of
the capsule, with `capsule_id` and the local-only `signature` and `key_id` fields removed.

AgentLedger's v2 record hash is SHA-256 over a domain tag followed by the RFC 8785 canonical JSON
of the record, so it rests on the same canonicalization rules. This folder checks that AgentLedger's canonicalizers, in both the TypeScript library and
the Python SDK, produce the capsule IDs the AAC conformance vectors expect.

## What the check does

For every case in AAC's frozen Class-1 vector set `vectors/capsule/`, the check:

1. Reads the capsule, or each capsule of a ledger case.
2. Removes `capsule_id`, `signature` and `key_id`.
3. Canonicalizes the rest with AgentLedger's own canonicalizer (`canonicalJson` in TypeScript,
   `canonical_json` in Python).
4. Compares the canonical text byte for byte with `canonical_preimages`, where the case records it.
5. Compares SHA-256 of that text with `capsule_id_recomputed`.

Eleven capsules have no expected ID. They test a verifier's fail-closed rules (an unsupported
`format_version` or `canonicalization_id`, a float or an unsafe integer in digest material), not a
canonicalizer, so the check counts them and skips them.

It does not run AAC's Class-1 verifier checks (disposition, effect, chain and reference rules).
AgentLedger does not implement an AAC verifier; this is a canonicalization and capsule ID check.
The export below is checked with AAC's own verifier.

## Result

Run on 2026-12-19 against `action-state-group/agent-action-capsule` at commit
`4405e8ec7b24c6abd46bd18d859949b53a7fc117`:

| Implementation | Cases read | Capsule IDs | Canonical texts |
|---|---|---|---|
| TypeScript (`@vluthra/agent-ledger`) | 147 | 169 of 169 match | 107 of 107 match |
| Python (`vluthra-agent-ledger`) | 147 | 169 of 169 match | 107 of 107 match |

The machine-readable outputs are in [`results/`](results/).

The TypeScript run first failed one case, `canonical-nested-member-named-proto`: the canonicalizer
dropped a nested member named `__proto__`, so two different values hashed the same, and a change to
such a member in a recorded input or output would not have been detected. That is fixed
in `src/core/canonical.ts`, with a test in `src/__tests__/v2.test.ts`. The Python SDK was not
affected.

Changing one character of any vector's input makes the check fail for that case, on both the
canonical text and the capsule ID.

## Run it yourself

```bash
git clone https://github.com/action-state-group/agent-action-capsule.git ../agent-action-capsule

# TypeScript library
npm ci && npm run build
node integrations/aac/check.mjs ../agent-action-capsule --json integrations/aac/results/ts.json

# Python SDK (standard library only, no install needed)
PYTHONPATH=python/src python3 integrations/aac/check.py ../agent-action-capsule --json integrations/aac/results/python.json
```

Both scripts read local files only and exit non-zero if any capsule ID or canonical text differs.

## Export a run as capsules

`export.mjs` turns v2 tool-call records into chained format-4 capsules. `run-mcp.mjs` records three
real MCP calls to a local server with made-up data (one normal, one blocked by policy, one that
errors) and exports them:

```bash
npm ci && npm run build && (cd mcp-demo && npm ci)      # Node 20 or newer
node integrations/aac/run-mcp.mjs integrations/aac/results/capsules
node --test integrations/aac/export.test.mjs

pip install ../agent-action-capsule/python              # AAC's reference verifier
agent-action-capsule verify --store integrations/aac/results/capsules
```

AAC's Python reference verifier (0.25.0, at the commit above) reports `ok: True` for all three,
one at a time and as a store. It notes that the `effect.type` value is not a registered one, which
AAC treats as informational.

| Recorded outcome | `disposition` | `effect` |
|---|---|---|
| `executed` | accept, `executed` | `confirmed`, with request and response digests |
| `blocked` | reject, `blocked` | none: nothing was dispatched |
| `errored` | accept, `errored` | `dispatched`, with the request digest only |

What enters a capsule is an allow-list. From the record: its random `id`, its `timestamp`, its
outcome, and digests of its `input` and `output`. From the caller: `operator`, `developer` and the
effect type. Session identifiers, record hashes (which commit to the session identifier), metadata
and reasoning never enter, in clear or as a digest.

Limits:

- AAC bars fractional numbers from digest material, so a call whose arguments or result contain one
  (`149.99` rather than `"149.99"`) is refused with an error, not rewritten.
- A digest of a short or guessable payload can be recovered by guessing. Keep user and account
  identifiers out of exported tool arguments and results.
- The capsules are not signed. No Producer Envelope is made.
- The exporter lives here, not in the published packages.

## What this does and does not show

The check shows that AgentLedger and AAC agree on the canonical form of the same JSON, so a capsule's
ID can be recomputed with AgentLedger's code. The export shows that three recorded outcomes can be
stated as capsules that AAC's reference verifier accepts.

It does not make AgentLedger an AAC verifier, it is not a conformance claim for any role, and it
claims no endorsement by the AAC authors. AgentLedger adds a per-session Merkle seal and external
anchoring, which the capsule draft does not define.
