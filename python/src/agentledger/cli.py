"""
agentledger command line

    python -m agentledger verify session.json [more.json ...]
    agentledger verify session.json

Verifies exported sessions (``session.export()``, the MCP demo gateway, or
AgentLedger for Agentforce's Export) on their own: record hashes, chain
linkage, session consistency, the session header and the Merkle root. Exits 0 when every file
verifies, 1 when one does not, 2 on a usage error. Same output as the npm
package's ``agent-ledger verify``.
"""

from __future__ import annotations

import json
import sys
from typing import Callable, List, Optional

from .types import VerificationCheck, VerificationResult
from .verification import verify_exported_session

NOTE = (
    "  note: the hashes cover every record and the seal; the session's agent, status, mode, "
    "platform and policy, and any export wrapper (such as salesforce), are labels and are not covered."
)

USAGE = "usage: agentledger verify <session.json> [more.json ...]"


def main(argv: Optional[List[str]] = None, out: Callable[[str], None] = print) -> int:
    """Runs the command; returns the exit code."""
    args = sys.argv[1:] if argv is None else argv
    emit = out

    def out(line: str) -> None:
        # ASCII only, so a Windows console in any code page shows it as written.
        emit(line.replace("\u2014", "-").replace("\u2013", "-"))

    if len(args) < 2 or args[0] != "verify":
        out(USAGE)
        return 2
    failed = 0
    for path in args[1:]:
        try:
            with open(path, encoding="utf-8") as f:
                doc = json.load(f)
        except (OSError, ValueError) as e:
            out(f"{path}: cannot read: {e}")
            failed += 1
            continue
        try:
            result = verify_exported_session(doc)
        except Exception as e:  # a malformed document fails; it never crashes
            result = VerificationResult(
                valid=False,
                message="cannot verify",
                checks=[VerificationCheck("document_shape", False, f"{type(e).__name__}: {e}")],
            )
        source = doc.get("salesforce") if isinstance(doc, dict) else None
        source = source if isinstance(source, dict) else {}
        label = f"{path} ({source['runName']})" if source.get("runName") else path
        out(f"{label}: {'VERIFIED' if result.valid else 'FAILED'}")
        for check in result.checks:
            out(f"  {'ok  ' if check.passed else 'FAIL'} {check.name}: {check.detail}")
        hidden = source.get("hiddenFields")
        if isinstance(hidden, list) and hidden:
            out(
                f"  note: {len(hidden)} record(s) were exported without values the exporting "
                "user could not read; they cannot verify."
            )
        out(NOTE)
        if not result.valid:
            failed += 1
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
