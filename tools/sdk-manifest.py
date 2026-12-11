"""Fingerprint an installed SDK and enumerate its target and build-host inputs."""
import argparse
import hashlib
import json
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument("sdk", type=Path)
parser.add_argument("--linkage", required=True)
parser.add_argument("--opencv", default="none")
parser.add_argument("--webgpu", choices=["ON", "OFF"], required=True)
parser.add_argument("--bytecode", choices=["ON", "OFF"], required=True)
args = parser.parse_args()
def sha(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()
def inventory(paths):
    return [{"path": p.relative_to(args.sdk).as_posix(), "sha256": sha(p)} for p in sorted(paths)]
stdlib = args.sdk / "share/python/lib/python3.11"
archives = sorted((args.sdk / "lib").glob("*.a"))
manifest = dict(abi={"emscripten": "7.0.4", "target": "wasm32", "pthreads": True,
                     "exceptions": "-fexceptions", "python": "3.11.14", "numpy": "1.26.4",
                     "torch": "2.7.1", "extensions": args.linkage, "opencv_provider": args.opencv,
                     "webgpu": args.webgpu == "ON", "checked_hash_bytecode": args.bytecode == "ON"},
                compiled_archives=inventory(archives),
                dynamic_extensions=inventory(stdlib.rglob("*.so")),
                python_packages=sorted(p.name for p in (stdlib / "site-packages").iterdir()
                                       if p.name != "__pycache__"),
                sdk_libraries=["libc", "libc++", "libc++abi", "ICU", "bzip2", "zlib"],
                host_tools=["CPython 3.11.14", "Cython 3.0.12", "Ninja 1.11.1.3",
                            "NumPy 1.26.4 vendored Meson", "protoc from pinned PyTorch submodule"])
(args.sdk / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
