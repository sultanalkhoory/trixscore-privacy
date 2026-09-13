# Bus-jam asset kit

Procedurally generated low-poly 3D assets for a bus-sorting puzzle game,
built entirely from a Blender Python script. No hand-modelling, no paid
assets, and every piece can be regenerated or restyled by editing numbers
in `build_assets.py`.

## What is in `export/`

| File pattern | Pieces | Notes |
|---|---|---|
| `car_<colour>.glb/.fbx` | 8 | 2 cells long, capacity 6 |
| `minibus_<colour>.glb/.fbx` | 8 | 3 cells long, capacity 16 |
| `bus_<colour>.glb/.fbx` | 8 | 4 cells long, capacity 24 |
| `*_mystery.glb/.fbx` | 3 | black body, white "?" on the roof |
| `passenger_<colour>.glb/.fbx` | 8 | head + torso + arms blob |
| `slot_open`, `slot_locked` | 2 | parking tiles; locked has the dashed "+" |
| `tunnel` | 1 | spawner gateway with roof arrow |
| `preview.png` | | catalogue render of everything above |
| `level_mockup.png` | | heart-shaped jam, queue and slot row |
| `asset_kit.blend` | | the whole catalogue scene, editable in Blender |

Colours: red, orange, yellow, green, cyan, blue, purple, pink.

## Regenerate

```
pip install bpy            # Blender as a Python module, no GUI needed
python3 build_assets.py    # ~4 minutes; writes into ./export
```

Or open Blender and run the script from the Scripting tab.

## Using in Unity

1. Copy `export/*.fbx` into `Assets/Models/`.
2. Each vehicle has material slots named `Body_<name>`, `Trim`, `Glass`,
   `Wheel`, `Arrow`, `Light`. In practice import one vehicle per length,
   then set the body colour per instance with a `MaterialPropertyBlock`
   or a per-colour material. The eight coloured exports exist so you can
   see them in the catalogue, not because you need eight prefabs.
3. Forward is +Y in Blender, which imports as +Z in Unity. Rotate the
   prefab root so the roof arrow points along the direction the vehicle
   drives when tapped.
4. One grid cell = 1.05 Blender units in the mock level. Vehicles are
   1 unit wide and 2 / 3 / 4 units long.

## Restyling

All shape numbers live at the top of `build_assets.py` (`WIDTH`,
`BODY_H`, `LENGTHS`) and inside `build_vehicle`. The palette is the
`PALETTE` dict. Bevel width is what makes the pieces look like chunky
toys; raise it for rounder, lower it for boxier.
