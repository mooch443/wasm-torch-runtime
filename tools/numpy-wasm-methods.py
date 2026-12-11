"""Preserve CPython's flag-selected method signatures in the Wasm build."""

import re
import sys
from pathlib import Path

source = Path(sys.argv[1]) / "numpy/core/src"
check_only = "--check" in sys.argv[2:]
# PyMethodDef stores all implementations as PyCFunction. Check the actual
# calling convention before erasing the type with CPython's storage cast.
signatures = {
    "METH_VARARGS|METH_KEYWORDS": "PyCFunctionWithKeywords",
    "METH_FASTCALL|METH_KEYWORDS": "_PyCFunctionFastWithKeywords",
    "METH_FASTCALL": "_PyCFunctionFast",
}

def check_method(match):
    name, flags = match.groups()
    signature = signatures.get(flags.replace(" ", ""))
    if signature is None:
        return match.group()
    return f"_PyCFunction_CAST(({signature}){name}),\n        {flags},"

for filename in ("multiarray/scalartypes.c.src", "multiarray/methods.c",
                 "multiarray/multiarraymodule.c", "umath/ufunc_object.c"):
    path = source / filename
    text = path.read_text()
    updated = re.sub(r"\(PyCFunction\) *([\w@]+),\n +([A-Z_ |]+),", check_method, text)
    if updated != text:
        if check_only:
            sys.exit(1)
        path.write_text(updated)
