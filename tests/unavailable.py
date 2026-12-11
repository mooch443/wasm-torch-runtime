import torch

assert not torch.webgpu.is_available()
assert torch.webgpu.device_count() == 0
assert (torch.tensor([2, 3]) ** 2).tolist() == [4, 9]
