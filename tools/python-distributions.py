"""Install the locked Python portion of the runtime into a dedicated prefix."""
import argparse
import hashlib
import json
import shutil
import tarfile
import tempfile
import urllib.request
from pathlib import Path
from zipfile import ZipFile

parser = argparse.ArgumentParser()
parser.add_argument("work", type=Path)
parser.add_argument("--detector", action="store_true")
args = parser.parse_args()
tools = Path(__file__).resolve().parent
cache = args.work / "downloads"
cache.mkdir(parents=True, exist_ok=True)
dest = args.work / "install/python/lib/python3.11/site-packages"
dest.mkdir(parents=True, exist_ok=True)
for record in json.loads((tools.parent / "locks/python.json").read_text()):
    if record["name"] == "ultralytics" and not args.detector:
        continue
    archive = cache / record["filename"]
    if not archive.exists():
        with tempfile.NamedTemporaryFile(dir=cache, delete=False) as tmp:
            with urllib.request.urlopen(record["url"], timeout=90) as remote:
                shutil.copyfileobj(remote, tmp)
        downloaded = Path(tmp.name)
        if hashlib.sha256(downloaded.read_bytes()).hexdigest() != record["sha256"]:
            downloaded.unlink()
            raise ValueError(f"Bad download: {archive.name}")
        downloaded.replace(archive)
    if hashlib.sha256(archive.read_bytes()).hexdigest() != record["sha256"]:
        raise ValueError(f"Checksum mismatch: {archive}")
    if archive.suffix == ".whl":
        with ZipFile(archive) as wheel:
            wheel.extractall(dest)
    else:
        package, directory = {"pyyaml": ("yaml", "lib/yaml"),
                              "markupsafe": ("markupsafe", "src/markupsafe")}[record["name"]]
        with tarfile.open(archive) as source:
            for member in source.getmembers():
                rel = Path(*Path(member.name).parts[1:])
                if member.isfile() and rel.is_relative_to(directory) and rel.suffix in {".py", ".typed"}:
                    output = dest / package / rel.relative_to(directory)
                    output.parent.mkdir(parents=True, exist_ok=True)
                    with source.extractfile(member) as src, output.open("wb") as target:
                        shutil.copyfileobj(src, target)
