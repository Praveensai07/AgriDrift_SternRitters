const form = document.querySelector("#upload-form");
const input = document.querySelector("#image-input");
const dropZone = document.querySelector("#drop-zone");
const status = document.querySelector("#status");
const button = document.querySelector("#analyze-button");
const previewWrap = document.querySelector("#preview-wrap");
const preview = document.querySelector("#source-preview");
const results = document.querySelector("#results");

const sprayForm = document.querySelector("#spray-form");
const sprayButton = document.querySelector("#run-next-model-btn");
const sprayStatus = document.querySelector("#spray-status");
const sprayResults = document.querySelector("#spray-results");

let previewUrl = null;
let currentRunId = null;

function readableSize(bytes) {
  return bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(0)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function setFile(file) {
  if (!file) return;
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = URL.createObjectURL(file);
  preview.src = previewUrl;
  document.querySelector("#preview-name").textContent = file.name;
  document.querySelector("#preview-size").textContent = readableSize(file.size);
  previewWrap.classList.remove("hidden");
  document.querySelector("#file-title").textContent = "Image selected";
  document.querySelector("#file-detail").textContent = "Ready to run the segmentation model";
  status.textContent = "";
}

input.addEventListener("change", () => setFile(input.files?.[0]));
document.querySelector("#clear-file").addEventListener("click", () => {
  input.value = "";
  previewWrap.classList.add("hidden");
  document.querySelector("#file-title").textContent = "Drop an image here";
  document.querySelector("#file-detail").textContent = "or click to browse · maximum 25 MB";
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = null;
});

for (const eventName of ["dragenter", "dragover"]) {
  dropZone.addEventListener(eventName, (event) => { event.preventDefault(); dropZone.classList.add("drag-over"); });
}
for (const eventName of ["dragleave", "drop"]) {
  dropZone.addEventListener(eventName, (event) => { event.preventDefault(); dropZone.classList.remove("drag-over"); });
}
dropZone.addEventListener("drop", (event) => {
  const file = event.dataTransfer.files?.[0];
  if (!file) return;
  const transfer = new DataTransfer(); transfer.items.add(file); input.files = transfer.files; setFile(file);
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const file = input.files?.[0];
  if (!file) return;
  const body = new FormData();
  body.append("image", file);
  button.disabled = true;
  button.querySelector("span:first-child").textContent = "Analyzing image…";
  status.textContent = "Running RGB segmentation and calculating grid coverage.";
  results.classList.add("hidden");
  sprayResults.classList.add("hidden");
  sprayStatus.textContent = "";

  try {
    const response = await fetch("/api/predict", { method: "POST", body });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Analysis failed.");

    currentRunId = result.run_id;
    document.querySelector("#mask-image").src = result.artifacts.mask;
    document.querySelector("#grid-image").src = result.artifacts.density_grid;
    document.querySelector("#mask-download").href = result.artifacts.mask;
    document.querySelector("#grid-download").href = result.artifacts.density_grid;
    document.querySelector("#overall-coverage").textContent = `${result.predicted_weedy_rice_pixel_percentage.toFixed(2)}%`;
    document.querySelector("#result-summary").textContent = `Analyzed ${result.input_filename} · ${result.image_width} × ${result.image_height} px`;

    results.classList.remove("hidden");
    results.scrollIntoView({ behavior: "smooth", block: "start" });
    status.textContent = "Model 1 complete. Enter prescribed pesticide per acre and available pesticide in the fixed 16 L tank.";
  } catch (error) {
    status.textContent = error.message;
  } finally {
    button.disabled = false;
    button.querySelector("span:first-child").textContent = "Analyze image";
  }
});

sprayForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!currentRunId) {
    sprayStatus.textContent = "Run Model 1 on an image first.";
    return;
  }

  const prescribedValue = document.querySelector("#prescribed-pesticide").value.trim();
  const prescribedPesticide = Number(prescribedValue);
  const availableValue = document.querySelector("#available-pesticide").value.trim();
  const availablePesticide = Number(availableValue);
  if (!prescribedValue || !Number.isFinite(prescribedPesticide) || prescribedPesticide < 0) {
    sprayStatus.textContent = "Prescribed pesticide per acre must be a number greater than or equal to 0.";
    return;
  }
  if (!availableValue || !Number.isFinite(availablePesticide) || availablePesticide < 0 || availablePesticide > 16) {
    sprayStatus.textContent = "Available pesticide in tank must be between 0 and 16 L.";
    return;
  }

  sprayButton.disabled = true;
  sprayButton.querySelector("span:first-child").textContent = "Running spray planner…";
  sprayStatus.textContent = "Predicting grid spray priorities and enforcing the effective prescribed / tank budget.";

  try {
    const response = await fetch("/api/spray-plan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        run_id: currentRunId,
        prescribed_pesticide_l: prescribedPesticide,
        available_pesticide_l: availablePesticide,
      }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Spray planner failed.");

    const cacheBust = `?t=${Date.now()}`;
    document.querySelector("#spray-map-image").src = data.download_urls.spray_map_png + cacheBust;
    document.querySelector("#spray-map-download").href = data.download_urls.spray_map_png;
    document.querySelector("#spray-csv-download").href = data.download_urls.spray_grid_csv;
    document.querySelector("#spray-json-download").href = data.download_urls.spray_plan_json;

    document.querySelector("#spray-allocated").textContent = `${data.total_allocated_pesticide_l.toFixed(2)} / ${data.effective_budget_l.toFixed(2)} L`;
    document.querySelector("#spray-remaining").textContent = `${data.remaining_in_tank_l.toFixed(2)} L`;
    document.querySelector("#zone-high").textContent = `${data.zone_counts.HIGH_SPRAY} cells`;
    document.querySelector("#zone-medium").textContent = `${data.zone_counts.MEDIUM_SPRAY} cells`;
    document.querySelector("#zone-low").textContent = `${data.zone_counts.LOW_SPRAY} cells`;
    document.querySelector("#zone-no").textContent = `${data.zone_counts.NO_SPRAY} cells`;

    sprayResults.classList.remove("hidden");
    sprayResults.scrollIntoView({ behavior: "smooth", block: "start" });
    sprayStatus.textContent = data.budget_constrained
      ? "Spray plan ready (effective prescribed / tank budget reached; remaining cells set to NO_SPRAY)."
      : "Spray plan ready. All outputs saved in the run folder.";
  } catch (error) {
    sprayStatus.textContent = error.message;
  } finally {
    sprayButton.disabled = false;
    sprayButton.querySelector("span:first-child").textContent = "Run next model";
  }
});

document.querySelector("#new-analysis").addEventListener("click", () => {
  results.classList.add("hidden");
  sprayResults.classList.add("hidden");
  currentRunId = null;
  form.scrollIntoView({ behavior: "smooth", block: "start" });
});
