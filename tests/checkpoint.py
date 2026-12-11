import io
import numpy as np
import torch

history = io.BytesIO()
np.savez(history, settings=np.array({np.int64(7): "epoch"}, dtype=object))
history.seek(0)
with np.load(history, allow_pickle=True) as restored:
    assert restored["settings"].item()[7] == "epoch"
values = np.zeros(3, dtype=np.int16)
values.fill(np.int16(4))
np.copyto(values, np.int16(9), where=[True, False, True])
assert values.tolist() == [9, 4, 9]
parameter = torch.nn.Parameter(torch.tensor([2.0]))
optimizer = torch.optim.SGD([parameter], lr=0.25)
parameter.square().sum().backward()
optimizer.step()
weights = io.BytesIO()
torch.save({"state_dict": {"weight": parameter.detach()}}, weights)
weights.seek(0)
assert torch.load(weights)["state_dict"]["weight"].item() == 1.0
