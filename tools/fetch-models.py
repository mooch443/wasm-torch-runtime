"""Fetch the optional YOLO models once. Browser tests read the verified local copies."""
from hashlib import sha256
from pathlib import Path
import tempfile
import urllib.request

root = Path(__file__).resolve().parents[1] / "tests/fixtures"
revision = "45588070f19053475015dd860367c7780dd34b2a"
for name, digest in [
    ("yolo26n.pt", "9b09cc8bf347f0fc8a5f7657480587f25db09b34bf33b0652110fb03a8ad4fef"),
    ("yolo26n-seg.pt", "361fbfabab285c3237700b6bb91d7ecfa602cd945fffda8dbe1242829b71e73f"),
]:
    dest = root / name
    if dest.exists() and sha256(dest.read_bytes()).hexdigest() == digest:
        continue
    url = f"https://huggingface.co/Ultralytics/YOLO26/resolve/{revision}/{name}"
    with urllib.request.urlopen(url, timeout=90) as response:
        contents = response.read()
    if sha256(contents).hexdigest() != digest:
        raise ValueError(f"{name} checksum mismatch")
    with tempfile.NamedTemporaryFile(dir=root, delete=False) as tmp:
        tmp.write(contents)
    Path(tmp.name).replace(dest)
