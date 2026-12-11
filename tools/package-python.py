"""Stage the selected Python distribution from scratch using the target's build interpreter."""
import argparse
import py_compile
import shutil
import sys
import tempfile
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument("source", type=Path)
parser.add_argument("destination", type=Path)
parser.add_argument("--mount", required=True)
parser.add_argument("--files", nargs="+", type=Path,
                    help="Stage the supplied files at the mount root instead of staging a distribution")
parser.add_argument("--bytecode", action="store_true")
parser.add_argument("--dynamic", action="store_true")
parser.add_argument("--detector", action="store_true")
parser.add_argument("--vision", action="store_true")
parser.add_argument("--resource", action="append", type=Path, default=[])
args = parser.parse_args()
if sys.version_info[:3] != (3, 11, 14):
    sys.exit("Use the pinned CPython 3.11.14 build interpreter")

vision = {"PIL", "torchvision", "cv2", "ultralytics"}
def copy_resource(path, dest, browser_path):
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(path, dest)
    if args.bytecode and dest.suffix == ".py":
        py_compile.compile(str(dest), dfile=browser_path, doraise=True, optimize=0,
                           invalidation_mode=py_compile.PycInvalidationMode.CHECKED_HASH)


def stage(source, stage_root, relative_root=Path()):
    for path in sorted(source.rglob("*")):
        rel = relative_root / path.relative_to(source)
        if not path.is_file() or "__pycache__" in rel.parts or path.suffix in {".pyc", ".a", ".o"}:
            continue
        if rel.parts[0] in {"test", "idlelib", "ensurepip", "config-3.11-wasm32-emscripten"}:
            continue
        if rel.parts[0] == "site-packages" and len(rel.parts) > 1:
            package = rel.parts[1].split("-")[0]
            if package == "ultralytics" and not args.detector:
                continue
            if package in vision and not args.vision:
                continue
        if path.suffix == ".so" and not args.dynamic:
            continue
        dest = stage_root / rel
        browser_path = f"{args.mount}/{rel.as_posix()}"
        if rel.as_posix() == "site-packages/torchvision/extension.py" and not args.dynamic:
            load = '    lib_path = _get_extension_path("_C")\n    torch.ops.load_library(lib_path)\n'
            contents = path.read_text()
            if contents.count(load) != 1:
                raise RuntimeError("Unexpected torchvision extension loader")
            patched = stage_root / "extension.py"
            patched.write_text(contents.replace(load, "    torch.ops.torchvision._cuda_version()\n"))
            copy_resource(patched, dest, browser_path)
            patched.unlink()
        else:
            copy_resource(path, dest, browser_path)


args.destination.parent.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(dir=args.destination.parent) as temp:
    distribution = Path(temp) / "distribution"
    distribution.mkdir()
    if args.files:
        for path in args.files:
            target = distribution / path.name
            if target.exists():
                raise ValueError(f"Duplicate packaged filename: {path.name}")
            copy_resource(path, target, f"{args.mount}/{path.name}")
    else:
        stage(args.source, distribution)
    for resource in args.resource:
        stage(resource, distribution, Path("site-packages"))
    if args.destination.exists():
        shutil.rmtree(args.destination)
    distribution.rename(args.destination)
