import sys
import numpy
import torch

assert "_torch_webgpu_wasm" not in sys.builtin_module_names
assert not hasattr(torch, "webgpu")
assert torch.from_numpy(numpy.arange(4)).sum().item() == 6
