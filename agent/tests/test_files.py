import base64

import pytest

from arena_agent import files


def test_list_download_upload_delete(tmp_path):
    (tmp_path / "folder").mkdir()
    (tmp_path / "folder" / "note.txt").write_text("hello", encoding="utf-8")
    listing = files.list_dir(str(tmp_path))
    assert listing["path"] == str(tmp_path)
    names = [entry["name"] for entry in listing["entries"]]
    assert "folder" in names
    assert listing["entries"][0]["isDir"] is True

    downloaded = files.download(str(tmp_path / "folder" / "note.txt"))
    assert downloaded["name"] == "note.txt"
    assert base64.b64decode(downloaded["data"]) == b"hello"

    target = tmp_path / "uploaded.bin"
    files.upload(str(target), base64.b64encode(b"abc").decode())
    assert target.read_bytes() == b"abc"

    files.delete(str(target))
    assert not target.exists()


def test_delete_refuses_drive_root(monkeypatch):
    monkeypatch.setattr(files, "is_root", lambda path: True)
    with pytest.raises(RuntimeError):
        files.delete("C:\\")
