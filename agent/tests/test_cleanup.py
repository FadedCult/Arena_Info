from __future__ import annotations

from arena_agent.files import cleanup_paths


def test_cleanup_paths_removes_contents_and_keeps_root(tmp_path):
    target = tmp_path / "steam-cache"
    target.mkdir()
    (target / "one.bin").write_bytes(b"12345")
    nested = target / "workshop"
    nested.mkdir()
    (nested / "two.bin").write_bytes(b"1234567890")

    result = cleanup_paths([str(target)])

    assert result["freedBytes"] == 15
    assert result["errors"] == []
    assert target.is_dir()
    assert list(target.iterdir()) == []


def test_cleanup_paths_rejects_drive_root(tmp_path):
    result = cleanup_paths(["C:\\"])
    assert result["errors"]
