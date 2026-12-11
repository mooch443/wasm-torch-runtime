from hashlib import sha256
from pathlib import Path
import cv2
import numpy as np
import torch
from ultralytics import YOLO
from _wasm_torch_runtime import http_get

def local_fixture(name, digest):
    status, content = http_get("tests/fixtures/" + name)
    assert status == 200 and sha256(content).hexdigest() == digest, name
    path = Path("/tmp") / name
    path.write_bytes(content)
    return path

image = cv2.imread(str(local_fixture("astronaut.png",
    "88431cd9653ccd539741b555fb0a46b61558b301d4110412b5bc28b5e3ea6cb5")))
def predict(model, device):
    output = YOLO(model).predict(image, device=torch.device(device), imgsz=320, verbose=False)[0]
    people = (output.boxes.cls == 0).nonzero().flatten()
    assert len(people), f"No astronaut detection on {device}"
    index = people[output.boxes.conf[people].argmax()].item()
    mask = output.masks.data[index].cpu().numpy() > 0 if output.masks is not None else None
    return output.boxes.xyxy[index].cpu().numpy(), mask

for name, digest in [
    ("yolo26n.pt", "9b09cc8bf347f0fc8a5f7657480587f25db09b34bf33b0652110fb03a8ad4fef"),
    ("yolo26n-seg.pt", "361fbfabab285c3237700b6bb91d7ecfa602cd945fffda8dbe1242829b71e73f"),
]:
    model = local_fixture(name, digest)
    box, mask = predict(model, "cpu")
    if "-seg" in name:
        assert mask is not None and mask.any()
    if hasattr(torch, "webgpu"):
        assert torch.webgpu.is_available()
        gpu_box, gpu_mask = predict(model, "webgpu:0")
        np.testing.assert_allclose(gpu_box, box, atol=2, rtol=0.02)
        if mask is not None:
            assert np.count_nonzero(mask & gpu_mask) / np.count_nonzero(mask | gpu_mask) >= 0.95
