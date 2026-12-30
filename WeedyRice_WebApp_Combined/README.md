# AgriDrift Combined Web App (Model 1 + Model 2)

A single Flask web application combining:
1. **Model 1 (`WeedyRice-UNet-v1`)** — untouched RGB segmentation model producing `weedy_rice_mask.png`, `weedy_rice_density_grid.png`, and `results.json`.
2. **Model 2 (`AgriDrift-SprayPlanner-RF-v1`)** — consumes Model 1's saved outputs plus your drone **tank capacity (L)** and **available pesticide (L)** to generate `spray_map.png`, `spray_grid.csv`, and `spray_plan.json`.

## Folder Placement (Important!)
Place this extracted `WeedyRice_WebApp_Combined` folder in the **same parent folder** as `WeedyRice_Model_Release`, so that:
```
<parent_folder>/
├── WeedyRice_Model_Release/
│   └── weights/weedy_rice_unet_v1.pth
└── WeedyRice_WebApp_Combined/
    ├── app.py
    ├── model_runtime.py
    ├── spray_planner/
    └── static/
```

## Run Locally
```bash
cd WeedyRice_WebApp_Combined
pip install -r requirements.txt
python app.py
```
Open `http://127.0.0.1:5000`:
1. Upload a field image and click **Analyze image** (runs Model 1).
2. Review Output 01 (mask) and Output 02 (density grid).
3. In **03 / NEXT MODEL**, enter **Tank capacity (L)** and **Available pesticide (L)** and click **Run next model →**.
4. View the predicted spray heatmap and download `spray_map.png`, `spray_grid.csv`, or `spray_plan.json`.
