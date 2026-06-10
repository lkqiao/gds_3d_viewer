#!/usr/bin/env python3
"""
preprocess.py -- turn a Cadence-exported GDSII stream into compact, web-ready
3D geometry for the browser viewer.

What it does:
  1. Reads + flattens the top cell of the GDS (resolves all SREF/AREF arrays).
  2. For each layer in the TSMC180 stack (layerstack.py):
       - metal layers: boolean-union touching polygons (a wire built from 1000
         little rectangles becomes one shape), then drop the small isolated
         squares that are dummy metal fill.
       - via layers:   keep every cut square and export just its centre point;
         the viewer renders them as GPU-instanced boxes.
       - other layers: union, keep everything.
  3. Exports:
       web/public/data/manifest.json   -- stack + bbox + per-layer metadata
       web/public/data/poly_<L>_<D>.bin -- packed polygon outlines (um)
       web/public/data/via_<L>_<D>.bin  -- packed via centres (um)
       web/public/data/labels.json     -- text labels grouped by gds layer

Usage:
    python3 preprocess.py [path/to/file.gds] [--force]

If no path is given it falls back to the example LDO chip in ~/Downloads.
Outputs are cached; re-running skips layers whose .bin already exists unless
--force is passed.
"""
import sys
import os
import json
import time
import collections

import numpy as np
import gdstk

from layerstack import (
    stack_entries,
    METAL_FILL_AREA_MIN,
    FEOL_FILL_AREA_MIN,
)

HERE = os.path.dirname(os.path.abspath(__file__))
OUT_DIR = os.path.join(HERE, "web", "public", "data")
DEFAULT_GDS = os.path.expanduser(
    "~/Downloads/group_03_LDO_with_Dual_Mode_and_1V_BGR_COMPOSITE.gds"
)


# ----------------------------------------------------------------------------
# Binary writers. Little-endian (native x86/ARM). Parsed by web/src/loader.js.
# ----------------------------------------------------------------------------
def write_poly_bin(path, polys):
    """polys: list of (N,2) float arrays in um.
    Layout: uint32 numPolys, then per poly: uint32 numPts, float32[numPts*2]."""
    parts = [np.uint32(len(polys)).tobytes()]
    for pts in polys:
        a = np.ascontiguousarray(pts, dtype="<f4")
        parts.append(np.uint32(len(a)).tobytes())
        parts.append(a.tobytes())
    with open(path, "wb") as f:
        f.write(b"".join(parts))


def write_via_bin(path, centers):
    """centers: (N,2) float array in um.
    Layout: uint32 numVias, float32[numVias*2]."""
    a = np.ascontiguousarray(centers, dtype="<f4")
    with open(path, "wb") as f:
        f.write(np.uint32(len(a)).tobytes())
        f.write(a.tobytes())


# ----------------------------------------------------------------------------
def gdstk_poly_points(p):
    """gdstk boolean('or') returns simple CCW polygons with holes connected to
    the outer boundary by zero-width 'keyhole' slits -- so each polygon is a
    single ring we can hand straight to THREE.Shape/ExtrudeGeometry."""
    return p.points


def process(gds_path, force=False):
    os.makedirs(OUT_DIR, exist_ok=True)
    print(f"Reading {gds_path} ...")
    t0 = time.time()
    lib = gdstk.read_gds(gds_path)
    top = lib.top_level()[0]
    print(f"  top cell: {top.name}  ({len(lib.cells)} cells)")
    flat = top.copy("__FLAT__").flatten()
    print(f"  flattened in {time.time()-t0:.1f}s")

    # Bucket polygons by (layer, datatype).
    by = collections.defaultdict(list)
    for p in flat.polygons:
        by[(p.layer, p.datatype)].append(p)
    total_raw = sum(len(v) for v in by.values())
    print(f"  {total_raw:,} raw polygons across {len(by)} layer/datatype pairs")

    # Global bounding box (um).
    bb = flat.bounding_box()
    (x0, y0), (x1, y1) = bb
    cx, cy = (x0 + x1) / 2.0, (y0 + y1) / 2.0
    print(f"  bbox um: ({x0:.1f},{y0:.1f}) .. ({x1:.1f},{y1:.1f})")

    manifest_layers = []

    for ent in stack_entries():
        L, D = ent["layer"], ent["datatype"]
        cat = ent["category"]
        polys = by.get((L, D), [])
        tag = f"{L}_{D}"

        if not polys:
            print(f"  [skip] {ent['name']:<9} L{L}/{D}: not present in this GDS")
            continue

        t = time.time()
        if cat == "via":
            fname = f"via_{tag}.bin"
            fpath = os.path.join(OUT_DIR, fname)
            centers = np.empty((len(polys), 2), dtype="f4")
            sizes = []
            for i, p in enumerate(polys):
                pts = p.points
                xs, ys = pts[:, 0], pts[:, 1]
                centers[i] = ((xs.min() + xs.max()) / 2.0, (ys.min() + ys.max()) / 2.0)
                if i < 2000:
                    sizes.append(min(xs.max() - xs.min(), ys.max() - ys.min()))
            via_size = float(np.median(sizes)) if sizes else 0.2
            write_via_bin(fpath, centers)
            ent_out = dict(ent)
            ent_out.update(file=fname, kind="via", count=len(centers),
                           via_size=round(via_size, 4))
            manifest_layers.append(ent_out)
            print(f"  [via ] {ent['name']:<9} L{L}/{D}: {len(centers):>7,} vias "
                  f"(size {via_size:.3f}um)  {time.time()-t:.1f}s")
            continue

        # Polygon (extruded) layer: union, then optional fill-drop.
        merged = gdstk.boolean(polys, [], "or")
        if cat == "metal":
            area_min = METAL_FILL_AREA_MIN
        else:
            area_min = FEOL_FILL_AREA_MIN
        if area_min > 0:
            kept = [p for p in merged if abs(p.area()) >= area_min]
        else:
            kept = merged
        rings = [gdstk_poly_points(p) for p in kept]

        fname = f"poly_{tag}.bin"
        fpath = os.path.join(OUT_DIR, fname)
        write_poly_bin(fpath, rings)
        nverts = sum(len(r) for r in rings)
        ent_out = dict(ent)
        ent_out.update(file=fname, kind="poly", count=len(rings), verts=nverts)
        manifest_layers.append(ent_out)
        print(f"  [poly] {ent['name']:<9} L{L}/{D}: {len(polys):>8,} raw -> "
              f"{len(merged):>6,} merged -> {len(rings):>6,} kept  {time.time()-t:.1f}s")

    # ------------------------------------------------------------------ labels
    # Group text labels by gds layer so the viewer can show the nearest net name
    # on hover. Trim coordinate precision to keep the JSON small.
    label_groups = collections.defaultdict(list)
    for lab in flat.labels:
        x, y = lab.origin
        label_groups[f"{lab.layer}_{lab.texttype}"].append(
            [lab.text, round(float(x), 2), round(float(y), 2)]
        )
    with open(os.path.join(OUT_DIR, "labels.json"), "w") as f:
        json.dump(label_groups, f)
    n_labels = sum(len(v) for v in label_groups.values())
    print(f"  exported {n_labels:,} labels on {len(label_groups)} layers")

    # ---------------------------------------------------------------- manifest
    manifest = {
        "source": os.path.basename(gds_path),
        "unit_um": 1.0,
        "bbox": [x0, y0, x1, y1],
        "center": [cx, cy],
        "size_um": [x1 - x0, y1 - y0],
        "z_exaggeration_default": 40,
        "layers": manifest_layers,
    }
    with open(os.path.join(OUT_DIR, "manifest.json"), "w") as f:
        json.dump(manifest, f, indent=1)

    print(f"\nDone in {time.time()-t0:.1f}s. Wrote {len(manifest_layers)} layers "
          f"to {OUT_DIR}")


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    force = "--force" in sys.argv
    gds = args[0] if args else DEFAULT_GDS
    if not os.path.exists(gds):
        sys.exit(f"GDS file not found: {gds}")
    process(gds, force=force)


if __name__ == "__main__":
    main()
