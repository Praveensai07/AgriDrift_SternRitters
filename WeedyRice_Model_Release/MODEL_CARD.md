# Model Card: WeedyRice-UNet-v1

## Intended use

Research baseline for locating pixels marked as weedy rice in the WeedyRice-RGBMS-DB UAV RGB dataset. This model does not segment total paddy canopy and is not a spraying controller or dose calculator.

## Input and output

- RGB, 3 channels, resized to 128 x 128 for inference.
- Two per-pixel classes: 0 = non-weedy-rice annotation, 1 = weedy-rice annotation.
- Source mask 0 means unmarked by the source weedy-rice annotation; it may include ordinary rice canopy as well as other image regions.

## Training and evaluation

- Compact U-Net, base width 8.
- Training: 446 images from 2024-06-02 and 2024-06-04.
- Validation: 41 images from 2024-09-30.
- Test: 247 images from 2025-01-15.
- Best validation-loss checkpoint: epoch 8 of 10.
- Test weedy-rice IoU: 68.29%; Dice: 81.16%; precision: 77.11%; recall: 85.66%; overall pixel accuracy: 76.74%.

These are pixel metrics on the held-out date from the supplied dataset. Performance on other locations, seasons, cameras, and growth stages is unverified.

## Limitations

- Do not interpret predicted weedy-rice coverage as paddy canopy density.
- Image-space grid fractions are not physical ground-area measurements.
- The 128 x 128 inference input limits boundary detail.
- No GPS, NIR, red-edge, crop stage, weather, pest pressure, chemical, or spray parameters are used.
- Do not derive a spray rate directly from segmentation coverage.

## Source data

WeedyRice-RGBMS-DB, DOI 10.17632/vt4s83pxx6.1. Review the provider's current licence and terms before external or commercial use.
