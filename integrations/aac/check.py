#!/usr/bin/env python3
"""AgentLedger x Agent Action Capsule (AAC) compatibility check, Python SDK.

Recomputes every capsule_id in the AAC Class-1 capsule vectors
(vectors/capsule/ in https://github.com/action-state-group/agent-action-capsule)
with the Python SDK's own RFC 8785 canonicalizer (agentledger.canonical_json)
and SHA-256, and compares each result with the value the corpus expects.
Where the corpus records the exact canonical text (canonical_preimages), the
canonicalizer's output is compared byte for byte too.

Usage (from the repository root, no install needed):
    PYTHONPATH=python/src python3 integrations/aac/check.py <path-to-agent-action-capsule> [--json out.json]

It reads only local files and never touches the network.
"""

from __future__ import annotations

import hashlib
import json
import subprocess
import sys
from pathlib import Path

from agentledger import canonical_json


def capsule_id_preimage_object(capsule: dict) -> dict:
    # AAC rule: remove the top-level capsule_id and, when present in a local
    # composite representation, the local-only signature and key_id fields.
    return {k: v for k, v in capsule.items() if k not in ("capsule_id", "signature", "key_id")}


def git_head(path: Path) -> str:
    try:
        return subprocess.run(
            ["git", "-C", str(path), "rev-parse", "HEAD"], capture_output=True, text=True, check=True
        ).stdout.strip()
    except Exception:
        return "unknown"


def main(argv: list[str]) -> int:
    positional = [a for a in argv if not a.startswith("--")]
    json_out = argv[argv.index("--json") + 1] if "--json" in argv else None
    if json_out in positional:
        positional.remove(json_out)
    if not positional:
        print(__doc__, file=sys.stderr)
        return 2
    aac_root = Path(positional[0]).resolve()
    vectors = aac_root / "vectors" / "capsule"
    repo_root = Path(__file__).resolve().parents[2]

    cases = sorted(p for p in vectors.iterdir() if p.is_dir())
    ids = {"pass": 0, "fail": 0}
    texts = {"pass": 0, "fail": 0}
    not_applicable: list[str] = []
    failures: list[dict] = []

    for case in cases:
        inp = json.loads((case / "input.json").read_text(encoding="utf-8"))
        exp = json.loads((case / "expected.json").read_text(encoding="utf-8"))
        pre = exp.get("canonical_preimages") or {}
        if isinstance(inp.get("ledger"), list):
            results = exp.get("results") or []
            items = [
                (f"ledger[{i}]", c, (results[i] if i < len(results) else {}).get("capsule_id_recomputed"),
                 pre.get(f"ledger[{i}].capsule_id"))
                for i, c in enumerate(inp["ledger"])
            ]
        else:
            items = [("capsule", inp, exp.get("capsule_id_recomputed"), pre.get("capsule_id"))]

        for label, capsule, want, want_text in items:
            if not isinstance(want, str):
                # Verifier-level fail-closed case: the corpus expects no capsule_id.
                not_applicable.append(f"{case.name} {label}")
                continue
            try:
                text = canonical_json(capsule_id_preimage_object(capsule))
            except Exception as e:  # noqa: BLE001
                ids["fail"] += 1
                failures.append({"case": case.name, "item": label, "reason": f"canonical_json raised: {e}"})
                continue
            if isinstance(want_text, str):
                if text == want_text:
                    texts["pass"] += 1
                else:
                    texts["fail"] += 1
                    failures.append({"case": case.name, "item": label, "reason": "canonical text differs",
                                     "got": text, "want": want_text})
            got = hashlib.sha256(text.encode("utf-8")).hexdigest()
            if got == want:
                ids["pass"] += 1
            else:
                ids["fail"] += 1
                failures.append({"case": case.name, "item": label, "reason": "capsule_id differs",
                                 "got": got, "want": want})

    summary = {
        "implementation": "AgentLedger Python SDK (vluthra-agent-ledger), agentledger.canonical_json",
        "agentledger_commit": git_head(repo_root),
        "aac_commit": git_head(aac_root),
        "vector_set": "vectors/capsule",
        "cases": len(cases),
        "capsule_ids": ids,
        "canonical_texts": texts,
        "not_applicable": len(not_applicable),
        "failures": failures,
    }
    print(f"AgentLedger Python vs AAC vectors/capsule @ {summary['aac_commit'][:12]}")
    print(f"  cases read:        {len(cases)}")
    print(f"  capsule IDs:       {ids['pass']} match, {ids['fail']} differ")
    print(f"  canonical texts:   {texts['pass']} match, {texts['fail']} differ")
    print(f"  no ID expected:    {len(not_applicable)} (verifier fail-closed cases, not run)")
    for f in failures:
        print(f"  FAIL {f['case']} {f['item']}: {f['reason']}")
    if json_out:
        Path(json_out).write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
