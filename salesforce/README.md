# AgentLedger for Salesforce has moved

The Salesforce implementation is now **AgentLedger for Agentforce**, in its own
repository:

**https://github.com/cluthrv/agentledger-salesforce**

It is an activity log for Agentforce agents, delivered as an unlocked package:
recorded Get, Update and Create Record actions, a record-page timeline, a change
detector for changes made outside those actions, an Agent Activity page, a Setup
page, and optional tamper evidence (v2 hashing and a Merkle seal).

Runs exported from Salesforce use the same v2 hashing as this repository's
libraries, so they verify independently:

```bash
npx @vluthra/agent-ledger verify <exported-run>.json
python -m agentledger verify <exported-run>.json
```

The earlier version that lived in this folder, built around agent-submitted
records only, is in this repository's git history.
