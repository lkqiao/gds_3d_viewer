import { Viewer } from "./viewer.js";
import { loadManifest, loadLabels } from "./loader.js";

const $ = (s) => document.querySelector(s);
const nextFrame = () => new Promise((r) => requestAnimationFrame(r));

async function boot() {
  const viewer = new Viewer($("#app"));
  const manifest = await loadManifest();
  viewer.setMeta(manifest);
  $("#src-name").textContent = manifest.source || "";

  // ---- build layers with a progress bar ----
  const bar = $("#loading-bar");
  const msg = $("#loading-msg");
  let polyTotal = 0, viaTotal = 0;
  for (let i = 0; i < manifest.layers.length; i++) {
    const def = manifest.layers[i];
    msg.textContent = `Building ${def.name} (${def.count.toLocaleString()} shapes)…`;
    bar.style.width = `${Math.round((i / manifest.layers.length) * 100)}%`;
    await nextFrame();
    await viewer.buildLayer(def);
    if (def.kind === "via") viaTotal += def.count; else polyTotal += def.count;
  }
  $("#loading").style.display = "none";
  $("#hud-stats").textContent =
    `${manifest.size_um[0].toFixed(0)}×${manifest.size_um[1].toFixed(0)} µm · ` +
    `${polyTotal.toLocaleString()} shapes · ${viaTotal.toLocaleString()} vias`;

  buildLayerPanel(viewer, manifest);
  wireControls(viewer);
  wireHover(viewer, await loadLabels());
  wireUpload();
  viewer.view("iso");
}

// ---- drag-drop / pick a new GDS, process server-side, reload ----
function wireUpload() {
  const dz = $("#dropzone");
  const fileInput = $("#gds-file");
  $("#load-gds").onclick = () => fileInput.click();
  fileInput.onchange = () => { if (fileInput.files[0]) uploadGds(fileInput.files[0]); };

  let depth = 0;
  window.addEventListener("dragenter", (e) => {
    if (![...e.dataTransfer.types].includes("Files")) return;
    depth++; dz.classList.add("show");
  });
  window.addEventListener("dragover", (e) => e.preventDefault());
  window.addEventListener("dragleave", () => { if (--depth <= 0) dz.classList.remove("show"); });
  window.addEventListener("drop", (e) => {
    e.preventDefault(); depth = 0; dz.classList.remove("show");
    const f = e.dataTransfer.files[0];
    if (f && /\.(gds|gds2|gdsii)$/i.test(f.name)) uploadGds(f);
  });
}

async function uploadGds(file) {
  const loading = $("#loading"), msg = $("#loading-msg");
  loading.style.display = "flex";
  loading.classList.add("busy");
  msg.textContent = `Processing ${file.name}… flattening + merging (can take a few minutes)`;
  try {
    const res = await fetch("/api/upload-gds", {
      method: "POST",
      headers: { "X-Filename": file.name },
      body: await file.arrayBuffer(),
    });
    const out = await res.json();
    if (!out.ok) throw new Error((out.log || "preprocess failed").split("\n").slice(-3).join(" "));
    msg.textContent = "Done — reloading…";
    location.reload();
  } catch (err) {
    loading.classList.remove("busy");
    msg.textContent = "Upload failed: " + err.message;
    console.error(err);
  }
}

function buildLayerPanel(viewer, manifest) {
  const host = $("#layers");
  host.innerHTML = "";
  manifest.layers.forEach((def, i) => {
    const row = document.createElement("div");
    row.className = "layer-row" + (def.visible === false ? " hidden-layer" : "");
    row.innerHTML = `
      <input type="checkbox" ${def.visible === false ? "" : "checked"} />
      <input type="color" class="swatch" value="${def.color}" title="layer colour" />
      <span class="layer-name">${def.name}</span>
      <span class="layer-gds">${def.layer}/${def.datatype}</span>`;
    const cb = row.querySelector("input[type=checkbox]");
    cb.addEventListener("change", () => {
      viewer.setLayerVisible(i, cb.checked);
      row.classList.toggle("hidden-layer", !cb.checked);
    });
    row.querySelector(".swatch").addEventListener("input", (e) =>
      viewer.setLayerColor(i, e.target.value));
    host.appendChild(row);
  });

  $("#all-on").onclick = (e) => { e.preventDefault(); toggleAll(viewer, host, true); };
  $("#all-off").onclick = (e) => { e.preventDefault(); toggleAll(viewer, host, false); };
}

function toggleAll(viewer, host, on) {
  host.querySelectorAll(".layer-row").forEach((row, i) => {
    const cb = row.querySelector("input[type=checkbox]");
    cb.checked = on;
    viewer.setLayerVisible(i, on);
    row.classList.toggle("hidden-layer", !on);
  });
}

function wireControls(viewer) {
  const exag = $("#exag"), exagVal = $("#exag-val");
  exag.addEventListener("input", () => {
    viewer.setExaggeration(+exag.value);
    exagVal.textContent = exag.value + "×";
  });

  const op = $("#opacity"), opVal = $("#opacity-val");
  op.addEventListener("input", () => {
    viewer.setOpacity(+op.value / 100);
    opVal.textContent = op.value + "%";
  });

  $("#view-iso").onclick = () => viewer.view("iso");
  $("#view-top").onclick = () => viewer.view("top");
  $("#view-front").onclick = () => viewer.view("front");
  $("#view-reset").onclick = () => viewer.view("iso");

  // ---- cross-section ----
  let clip = { enabled: false, axis: "x", t: 0.5, flip: false };
  const clipToggle = $("#clip-toggle");
  clipToggle.onclick = () => {
    clip.enabled = !clip.enabled;
    clipToggle.classList.toggle("active", clip.enabled);
    clipToggle.textContent = clip.enabled ? "Enabled" : "Enable";
    viewer.setClip(clip);
  };
  $("#clip-axis").querySelectorAll("button").forEach((b) => {
    if (b.dataset.axis === clip.axis) b.classList.add("active");
    b.onclick = () => {
      clip.axis = b.dataset.axis;
      $("#clip-axis").querySelectorAll("button").forEach((x) =>
        x.classList.toggle("active", x === b));
      viewer.setClip(clip);
    };
  });
  $("#clip-flip").onclick = () => { clip.flip = !clip.flip; viewer.setClip(clip); };
  const pos = $("#clip-pos"), posVal = $("#clip-pos-val");
  pos.addEventListener("input", () => {
    clip.t = +pos.value / 1000;
    posVal.textContent = Math.round(clip.t * 100) + "%";
    viewer.setClip(clip);
  });

  // ---- panel collapse ----
  const panel = $("#panel"), tp = $("#toggle-panel");
  tp.onclick = () => panel.classList.toggle("collapsed");
}

function wireHover(viewer, labelsRaw) {
  // index labels by gds layer number for nearest-net lookup
  const byLayer = new Map();
  for (const key in labelsRaw) {
    const ln = parseInt(key.split("_")[0], 10);
    if (!byLayer.has(ln)) byLayer.set(ln, []);
    const arr = byLayer.get(ln);
    for (const [t, x, y] of labelsRaw[key]) arr.push({ t, x, y });
  }

  const tip = $("#tooltip");
  const nameEl = tip.querySelector(".t-name");
  const gdsEl = tip.querySelector(".t-gds");
  const netEl = tip.querySelector(".t-net");

  viewer.onHover = (info) => {
    if (!info) { tip.style.display = "none"; return; }
    const d = info.def;
    nameEl.textContent = d.name;
    gdsEl.textContent = `GDS ${d.layer}/${d.datatype} · ${d.category}`;

    // nearest label on this gds layer within ~10 µm
    let net = "";
    const cands = byLayer.get(d.layer);
    if (cands) {
      let best = Infinity, bt = "";
      for (const c of cands) {
        const dx = c.x - info.umX, dy = c.y - info.umY;
        const dd = dx * dx + dy * dy;
        if (dd < best) { best = dd; bt = c.t; }
      }
      if (best < 100) net = bt; // within 10 µm
    }
    netEl.textContent = net ? `net: ${net}` : "";
    netEl.style.display = net ? "block" : "none";

    tip.style.display = "block";
    const x = info.screen.x + 14, y = info.screen.y + 14;
    tip.style.left = Math.min(x, window.innerWidth - 270) + "px";
    tip.style.top = y + "px";
  };
}

boot().catch((err) => {
  console.error(err);
  $("#loading-msg").textContent = "Error: " + err.message;
});
