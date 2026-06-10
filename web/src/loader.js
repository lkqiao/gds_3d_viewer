// Fetch + parse the binary geometry written by preprocess.py.
// Formats (little-endian) must stay in sync with write_poly_bin / write_via_bin.

// Cache-bust so a reload after re-running preprocess always fetches fresh data.
const V = "?_=" + Date.now();

export async function loadManifest() {
  const r = await fetch("data/manifest.json" + V);
  if (!r.ok) throw new Error("manifest.json not found — run preprocess.py first");
  return r.json();
}

export async function loadLabels() {
  try {
    const r = await fetch("data/labels.json" + V);
    if (!r.ok) return {};
    return r.json();
  } catch {
    return {};
  }
}

// poly bin: uint32 numPolys, then per poly: uint32 numPts, float32[numPts*2]
export async function loadPolyBin(file) {
  const buf = await (await fetch("data/" + file + V)).arrayBuffer();
  const dv = new DataView(buf);
  let off = 0;
  const n = dv.getUint32(off, true); off += 4;
  const polys = new Array(n);
  for (let i = 0; i < n; i++) {
    const m = dv.getUint32(off, true); off += 4;
    // byteOffset (off) is always a multiple of 4 here, safe for Float32Array view.
    polys[i] = new Float32Array(buf, off, m * 2);
    off += m * 8;
  }
  return polys;
}

// via bin: uint32 numVias, float32[numVias*2]  (x,y centres in um)
export async function loadViaBin(file) {
  const buf = await (await fetch("data/" + file + V)).arrayBuffer();
  const dv = new DataView(buf);
  const n = dv.getUint32(0, true);
  return { count: n, xy: new Float32Array(buf, 4, n * 2) };
}
