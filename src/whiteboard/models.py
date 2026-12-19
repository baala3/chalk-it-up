"""Speech model files, downloaded on first use and checked before they are kept."""

import hashlib
import urllib.request
from collections.abc import Callable
from pathlib import Path

_KOKORO_URL = "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.1"
_KOKORO_SHA256 = {
    "kokoro-v1.0.int8.onnx": "ae315a79b623f244700e4afb9246c46a26066782e049ba174bf3ba433970ee9c",
    "kokoro-v1.0.fp16.onnx": "f3a290d384fbb27966d462905c71a46cef9e5fd00516b40df32a0b4afe77ac96",
    "kokoro-v1.0.onnx": "beb0d1848dee9a49da392cc3df26958d46cfa35d321edf434f52949153f0df3a",
    "voices-v1.0.bin": "bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d",
}


def kokoro_file(
    name: str,
    folder: Path,
    base_url: str = _KOKORO_URL,
    on_bytes: Callable[[int], None] = lambda count: None,
) -> Path:
    """Path to a Kokoro file, downloading it if needed. `on_bytes` hears of each piece."""
    expected = _KOKORO_SHA256[name]
    path = folder / name
    if path.exists():
        return path

    folder.mkdir(parents=True, exist_ok=True)
    partial = path.with_name(name + ".part")
    digest = hashlib.sha256()
    with urllib.request.urlopen(f"{base_url}/{name}", timeout=60) as reply, partial.open("wb") as f:
        while chunk := reply.read(1 << 20):
            digest.update(chunk)
            f.write(chunk)
            on_bytes(len(chunk))
    if digest.hexdigest() != expected:
        partial.unlink()
        raise RuntimeError(f"{name} downloaded from {base_url} does not match its checksum")
    partial.replace(path)
    return path
