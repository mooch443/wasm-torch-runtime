import cv2
import numpy as np
from PIL import Image
from torchvision.ops import nms
import torch

image = Image.fromarray(np.array([[0, 3], [4, 9]], np.uint8))
assert list(image.point(lambda value: value + 1).getdata()) == [1, 4, 5, 10]
assert cv2.countNonZero(np.asarray(image)) == 3
boxes = torch.tensor([[0., 0., 8., 8.], [1., 1., 8., 8.]])
assert nms(boxes, torch.tensor([0.9, 0.5]), 0.5).tolist() == [0]
