"""
TSMC 180nm (1P6M salicide) layer stack for the GDS 3D viewer.

IMPORTANT: A GDS file only stores 2D polygons tagged with a *layer number* and
*datatype*. It contains NO z-height / thickness / material information -- that
lives in the process technology (the PDK), not the GDS. This file supplies that
missing third dimension.

The metal/via assignments below were derived directly from the geometry of the
example chip (vias are tiny uniform squares; metals are varied larger shapes;
wells are big and sparse) and match a standard TSMC 180nm 1P6M stack. The z0 /
thickness values use clean, slightly-exaggerated spacings so every layer is
visible in 3D -- they are approximate, not exact foundry numbers. Every field is
exported to manifest.json and can be edited live in the viewer UI.

Coordinates everywhere are micrometres (um). GDS datatype 0 = drawn geometry;
non-zero datatypes (pins/fill markers) are ignored on purpose (user asked for a
fill-free view).

Each entry:
    (name, gds_layer, gds_datatype, category, z0, thickness, color, visible)

category drives how preprocess.py treats it:
    metal   -> union touching polygons, then drop small isolated fill tiles
    via     -> keep every square, export as instance centres (no union)
    poly/active/well/implant/other -> union, light/no fill-drop
"""

# Ordered bottom -> top in z.
STACK = [
    # name        L    D  category   z0     thick  color      visible
    # Front-end names verified by spatial overlap analysis against the chip:
    #   L7 = Active/OD (291k um^2, the diffusion)  -- confident
    #   L3 covers ~19% of active -> the PMOS N-Well                -- likely
    #   L8 is disjoint from active -> a field implant              -- plausible
    #   L0 unions into ONE connected blanket (not separate gates) -> recognition/
    #      fill layer, NOT poly. No clean poly layer exists in this export.
    ("N-Well",     3,  0, "well",    -1.50,  1.50, "#1f3a5f", True),
    ("Active/OD",  7,  0, "active",   0.00,  0.30, "#2e8b57", True),
    ("Implant",    8,  0, "implant",  0.02,  0.10, "#6b5b95", False),
    ("Field(L0)",  0,  0, "other",    0.32,  0.18, "#b03a2e", False),  # blanket die-covering layer; hidden by default
    ("Contact",   15,  0, "via",      0.50,  0.50, "#9aa0a6", True),
    ("Metal1",    11,  0, "metal",    1.00,  0.50, "#4f9dde", True),
    ("Via1",      17,  0, "via",      1.50,  0.50, "#bdbdbd", True),
    ("Metal2",    16,  0, "metal",    2.00,  0.50, "#3fc1a0", True),
    ("Via2",      27,  0, "via",      2.50,  0.50, "#bdbdbd", True),
    ("Metal3",    18,  0, "metal",    3.00,  0.50, "#a06cd5", True),
    ("Via3",      29,  0, "via",      3.50,  0.50, "#bdbdbd", True),
    ("Metal4",    28,  0, "metal",    4.00,  0.50, "#e6892b", True),
    ("Via4",      32,  0, "via",      4.50,  0.50, "#bdbdbd", True),
    ("Metal5",    31,  0, "metal",    5.00,  0.50, "#e0533d", True),
    ("Via5",      39,  0, "via",      5.50,  0.50, "#bdbdbd", True),
    ("Metal6",    33,  0, "metal",    6.00,  0.80, "#f1c40f", True),
]

# Fill-drop: after unioning a metal layer, isolated polygons smaller than this
# area (um^2) are treated as dummy planarization fill and discarded. Real signal
# wires merge into much larger shapes and survive.
METAL_FILL_AREA_MIN = 1.0

# Front-end-of-line layers get a gentler fill threshold (or none).
FEOL_FILL_AREA_MIN = 0.0  # keep everything

FIELDS = ("name", "layer", "datatype", "category", "z0", "thickness", "color", "visible")


def stack_entries():
    """Yield the stack as dicts."""
    for row in STACK:
        yield dict(zip(FIELDS, row))
