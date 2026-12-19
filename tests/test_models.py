import hashlib

import pytest

from chalk_it_up import models


@pytest.fixture
def published(tmp_path, monkeypatch):
    """A local stand-in for the release page, holding one file."""
    source = tmp_path / "release"
    source.mkdir()
    (source / "voice.bin").write_bytes(b"model bytes")
    monkeypatch.setitem(
        models._KOKORO_SHA256, "voice.bin", hashlib.sha256(b"model bytes").hexdigest()
    )
    return source


def test_downloads_once(published, tmp_path):
    folder = tmp_path / "models"
    path = models.kokoro_file("voice.bin", folder, published.as_uri())
    assert path.read_bytes() == b"model bytes"
    (published / "voice.bin").unlink()
    assert models.kokoro_file("voice.bin", folder, published.as_uri()) == path


def test_corrupt_download_is_not_kept(published, tmp_path):
    (published / "voice.bin").write_bytes(b"truncated")
    folder = tmp_path / "models"
    with pytest.raises(RuntimeError, match="checksum"):
        models.kokoro_file("voice.bin", folder, published.as_uri())
    assert list(folder.iterdir()) == []
