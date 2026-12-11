import importlib
import importlib.util
import sys
from pathlib import Path

module_name = "sympy.polys.polyquinticconst"
assert module_name not in sys.modules, "Run this regression with a fresh interpreter"
reads = []
def observe(event, args):
    if event == "open" and isinstance(args[0], str) and "polyquinticconst" in args[0]:
        reads.append(args[0])
    if event == "compile" and args[1].endswith("polyquinticconst.py"):
        raise AssertionError("SymPy quintic source compiled during browser import")
sys.addaudithook(observe)
module = importlib.import_module(module_name)
assert module.__cached__ in reads
assert Path(module.__cached__).read_bytes()[4:8] == (3).to_bytes(4, "little")
