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

## Getting started (step by step)

### Prerequisites

You need these installed once on your machine:

- **Python 3.9+** — check with `python3 --version`
- **Node.js 18+ and npm** — check with `node --version` and `npm --version`
  (install from <https://nodejs.org> if missing)
- **git** — to clone the repo

### Step 1 — Get the code

```bash
git clone https://github.com/lkqiao/gds_3d_viewer.git
cd gds_3d_viewer
```

### Step 2 — Install dependencies (one time only)

```bash
# Python libraries that parse the GDS (gdstk, numpy)
python3 -m pip install -r requirements.txt

# JavaScript libraries for the 3D viewer (three, vite)
cd web
npm install
cd ..
```

You only ever do Step 2 once per machine.

### Step 3 — Turn your GDS into 3D data

Point the preprocessor at your `.gds` file. This flattens it, merges the
geometry, and writes the web-ready files into `web/public/data/`.

```bash
python3 preprocess.py /path/to/your_chip.gds
```

> First run on a big chip can take a few minutes (it's merging millions of
> polygons). You'll see per-layer progress printed in the terminal. When it
> says `Done`, the data is ready.

### Step 4 — Start the viewer

```bash
cd web
npm run dev
```

This starts a local web server and **automatically opens your browser** at
**<http://localhost:5173>**. You'll see your chip in 3D.

**Leave this terminal window open** — the viewer only works while this command
is running. If you closed the browser tab, just go to
<http://localhost:5173> again.

### Step 5 — Stop the viewer when you're done

In the terminal running `npm run dev`, press **`Ctrl + C`**. That shuts the
server down. The chip data stays on disk, so next time you only need Step 4.

> **Is the server always running?** No. It runs *only* while `npm run dev` is
> active, and it does **not** start automatically when you boot your computer.
> Normal use is: `npm run dev` when you want to look at a chip → `Ctrl + C`
> when you're finished.
>
> If you ever started it in the background and lost the terminal, you can stop
> it by port:
> ```bash
> lsof -ti tcp:5173 | xargs kill
> ```

## Viewing a different chip

Two ways:

1. **Drag and drop** — with the viewer open, drag any `.gds` file onto the
   window (or click **Load GDS** in the top-right). It re-processes the file
   and reloads automatically. *(Takes a couple of minutes for large files.)*
2. **From the terminal** — stop the server, run
   `python3 preprocess.py /path/to/other.gds`, then `npm run dev` again.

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
