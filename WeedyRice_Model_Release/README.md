# WeedyRice-UNet-v1 Model Release

This folder contains the trained checkpoint and the exact model definition needed to load it.

## Contents

- `weights/weedy_rice_unet_v1.pth`: best validation-loss checkpoint (epoch 8)
- `model.py`: U-Net architecture used for training
- `model_config.json`: architecture, input size, and class mapping
- `MODEL_CARD.md`: training/test details, intended use, and limitations
- `SHA256SUMS.txt`: checkpoint integrity checksum

## Model contract

Input: RGB image resized to 128 x 128. Output: binary per-pixel segmentation, class 0 `non_weedy_rice`, class 1 `weedy_rice`.

This is not a total paddy-canopy model. Its negative class does not mean non-crop.
