"""The ``agentledger verify`` command."""

from __future__ import annotations

import json

from agentledger import ActionType, AgentLedgerSession
from agentledger.cli import main


def _exported() -> dict:
    session = AgentLedgerSession(agent_id="cli-test", canonicalization="v2")
    session.record(
        agent_id="cli-test",
        action_type=ActionType.DECISION,
        input={"context": "Priority High"},
        output={"result": "Escalate"},
        reasoning="Meets the criteria.",
    )
    session.seal()
    return json.loads(json.dumps(session.export()))


def _write(tmp_path, doc) -> str:
    path = tmp_path / "session.json"
    path.write_text(json.dumps(doc), encoding="utf-8")
    return str(path)


def test_an_intact_session_verifies(tmp_path):
    lines: list = []
    assert main(["verify", _write(tmp_path, _exported())], lines.append) == 0
    assert lines[0].endswith("VERIFIED")


def test_a_tampered_session_fails_and_names_the_check(tmp_path):
    doc = _exported()
    doc["records"][0]["reasoning"] += "."
    lines: list = []
    assert main(["verify", _write(tmp_path, doc)], lines.append) == 1
    assert any("FAIL hash_chain_integrity" in line for line in lines)


def test_output_is_ascii_for_any_console(tmp_path):
    doc = _exported()
    doc["records"][0]["reasoning"] += "."
    lines: list = []
    main(["verify", _write(tmp_path, doc)], lines.append)
    assert all(line.isascii() for line in lines), [line for line in lines if not line.isascii()]


def test_records_exported_without_hidden_values_are_noted(tmp_path):
    doc = {**_exported(), "salesforce": {"runName": "AAS-0001", "hiddenFields": [{"sequenceNumber": 0}]}}
    lines: list = []
    main(["verify", _write(tmp_path, doc)], lines.append)
    assert "(AAS-0001)" in lines[0]
    assert any("1 record(s) were exported without values" in line for line in lines)


def test_usage_and_unreadable_files(tmp_path):
    assert main([], lambda _: None) == 2
    assert main(["verify", str(tmp_path / "missing.json")], lambda _: None) == 1


def test_platform_action_types_verify(tmp_path):
    """Salesforce records types such as "Data_Change"; the verifier checks them as text."""
    from agentledger import compute_merkle_root_v2, hash_record_dict_v2

    doc = _exported()
    record = doc["records"][0]
    record["actionType"] = "Data_Change"
    record["hash"] = hash_record_dict_v2(record)
    doc["session"]["merkleRoot"] = compute_merkle_root_v2([record["hash"]])
    lines: list = []
    assert main(["verify", _write(tmp_path, doc)], lines.append) == 0, "\n".join(lines)
