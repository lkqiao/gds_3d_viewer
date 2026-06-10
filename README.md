# GDS 3D Viewer

Turn a Cadence-exported GDSII stream into an interactive 3D model of the chip —
the stacked metal/via/poly layers, drag-to-orbit, zoom, cross-sections, and
hover-to-identify with net names.

A GDS file only contains 2D polygons tagged with a **layer number** + datatype.
The third dimension (which layer is metal vs via, how thick, how high) comes
from the **process technology**, not the GDS. `layerstack.py` supplies that for
TSMC 180nm (1P6M) and is fully editable — names, z-heights, thicknesses and
colours can also be changed live in the viewer.

## How it works

```
  your.gds ──▶ preprocess.py ──▶ web/public/data/*.bin ──▶ Three.js viewer
              (Python, gdstk)     (compact geometry)        (browser)
```

`preprocess.py` flattens the GDS, **unions** touching polygons (a wire made of
1000 little rectangles becomes one shape), **drops dummy metal fill**, keeps via
cuts as instance points, and writes a few hundred KB of binary geometry. The
example LDO chip goes from **6.1 M polygons → a few thousand** that render
smoothly.

## Setup

```bash
# 1. Python preprocessing (one time per GDS)
cd gds_3d_viewer
python3 -m pip install -r requirements.txt
python3 preprocess.py /path/to/your.gds      # defaults to the example LDO in ~/Downloads

# 2. Web viewer
cd web
npm install
npm run dev                                   # opens http://localhost:5173
```

Re-run `preprocess.py` with a different GDS to view a different chip (then
refresh the browser).

## Controls

| Action | How |
|--------|-----|
| Rotate | left-drag |
| Zoom   | scroll |
| Pan    | right-drag |
| Identify layer / net | hover a shape → tooltip |
| Cross-section | enable in panel, pick X/Y/Z axis, drag Position |
| Vertical exaggeration | Z-exaggerate slider (chip is ~6 µm tall vs 950 µm wide) |
| Show/hide layers | checkboxes; recolour with the swatch |

## Layer mapping (TSMC 180nm)

Derived from the example chip's geometry (vias = tiny uniform squares, metals =
varied shapes). Edit `layerstack.py` to fix names / heights / colours for your
process, then re-run `preprocess.py`.

| GDS | Layer | GDS | Layer |
|-----|-------|-----|-------|
| 3   | N-Well | 17 | Via1 |
| 7   | Active/OD | 16 | Metal2 |
| 0   | Poly (verify) | 27 | Via2 |
| 15  | Contact | 18 | Metal3 |
| 11  | Metal1 | … | … up to Metal6 (33) |
