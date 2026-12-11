import torch

assert torch.webgpu.is_available()
a = torch.arange(16, dtype=torch.float32).reshape(4, 4)
before = torch.webgpu.runtime_stats()["dispatches"]
gpu = a.to("webgpu:0")
torch.testing.assert_close((gpu @ gpu.T).cpu(), a @ a.T)
assert torch.webgpu.runtime_stats()["dispatches"] > before
