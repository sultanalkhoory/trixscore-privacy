"""
Procedural low-poly asset kit for a bus-sorting puzzle game.

Builds, with no external files:
  * vehicles in three lengths (car / minibus / bus), rounded body, dark
    windows, wheels, headlights, a white roof arrow, ready to recolour
  * a "mystery" variant: black body with a white "?" on the roof
  * a passenger blob (head + body) in the same chunky style
  * a parking-slot tile, a locked "+" slot tile and a tunnel spawner
Exports every piece as .glb and .fbx into ./export and renders a
catalogue image to ./export/preview.png.

Run with the Blender Python module (pip install bpy) or inside Blender:
    python3 build_assets.py
    blender -b -P build_assets.py

Unity import: drop export/*.fbx into Assets/Models. Each vehicle has
material slots named Body, Trim, Glass, Wheel, Arrow. Swap the Body
material colour per vehicle instance; everything else is shared.
"""
import math
import os

import bpy
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "export")
os.makedirs(OUT, exist_ok=True)

# Game palette: name -> sRGB hex. Matches the eight colours the genre uses.
PALETTE = {
    "red": "E24B4B",
    "orange": "F08A2C",
    "yellow": "F2C12E",
    "green": "58B94A",
    "cyan": "45C9D9",
    "blue": "3B7DE9",
    "purple": "9B4FDB",
    "pink": "E85BA8",
}

# length name -> (body length in units, capacity shown in game)
LENGTHS = {"car": (2.0, 6), "minibus": (3.0, 16), "bus": (4.0, 24)}
WIDTH = 1.0
BODY_H = 0.62
GROUND_CLEAR = 0.16


# ----------------------------------------------------------------- helpers
def hex_to_linear(h):
    r, g, b = (int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4))

    def lin(c):
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    return (lin(r), lin(g), lin(b), 1.0)


def material(name, hexcol, rough=0.55, metal=0.0):
    m = bpy.data.materials.get(name)
    if m:
        return m
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = hex_to_linear(hexcol)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    return m


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    for m in list(bpy.data.materials):
        bpy.data.materials.remove(m)


def box(name, size, loc, mat, bevel=0.08, segments=3):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc)
    o = bpy.context.object
    o.name = name
    o.scale = (size[0], size[1], size[2])
    bpy.ops.object.transform_apply(scale=True)
    if bevel > 0:
        b = o.modifiers.new("Bevel", "BEVEL")
        b.width = bevel
        b.segments = segments
        b.limit_method = "ANGLE"
    o.data.materials.append(mat)
    smooth_by_angle(o)
    return o


def cylinder(name, radius, depth, loc, rot, mat, verts=20):
    bpy.ops.mesh.primitive_cylinder_add(
        vertices=verts, radius=radius, depth=depth, location=loc, rotation=rot
    )
    o = bpy.context.object
    o.name = name
    o.data.materials.append(mat)
    b = o.modifiers.new("Bevel", "BEVEL")
    b.width = min(0.03, radius * 0.2)
    b.segments = 2
    smooth_by_angle(o)
    return o


def sphere(name, radius, loc, mat):
    bpy.ops.mesh.primitive_uv_sphere_add(
        segments=20, ring_count=12, radius=radius, location=loc
    )
    o = bpy.context.object
    o.name = name
    o.data.materials.append(mat)
    bpy.ops.object.shade_smooth()
    return o


def smooth_by_angle(o):
    bpy.context.view_layer.objects.active = o
    o.select_set(True)
    bpy.ops.object.shade_smooth()
    try:
        bpy.ops.object.shade_auto_smooth(angle=math.radians(35))
    except Exception:
        pass


def join(objects, name):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objects:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.object.modifier_apply
    for o in objects:
        bpy.context.view_layer.objects.active = o
        for mod in list(o.modifiers):
            bpy.ops.object.modifier_apply(modifier=mod.name)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.object.join()
    j = bpy.context.object
    j.name = name
    return j


def arrow_mesh(name, length, width, thickness, mat):
    """Flat chevron-arrow pointing +Y, centred at origin."""
    hw = width / 2
    shaft_w = width * 0.42
    head_len = length * 0.45
    y0, y1, y2 = -length / 2, length / 2 - head_len, length / 2
    verts2d = [
        (-shaft_w / 2, y0), (shaft_w / 2, y0), (shaft_w / 2, y1),
        (hw, y1), (0, y2), (-hw, y1), (-shaft_w / 2, y1),
    ]
    verts = [(x, y, 0) for x, y in verts2d] + [(x, y, thickness) for x, y in verts2d]
    n = len(verts2d)
    faces = [list(range(n))[::-1], list(range(n, 2 * n))]
    for i in range(n):
        a, b = i, (i + 1) % n
        faces.append([a, b, b + n, a + n])
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    me.update()
    o = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(o)
    o.data.materials.append(mat)
    return o


def text_mesh(name, text, size, thickness, mat):
    bpy.ops.object.text_add()
    t = bpy.context.object
    t.data.body = text
    t.data.size = size
    t.data.extrude = thickness / 2
    t.data.align_x = "CENTER"
    t.data.align_y = "CENTER"
    bpy.ops.object.convert(target="MESH")
    t = bpy.context.object
    t.name = name
    t.data.materials.append(mat)
    return t


# ---------------------------------------------------------------- builders
def build_vehicle(kind, body_hex, name, mystery=False):
    L, _cap = LENGTHS[kind]
    body_mat = material("Body_" + name, body_hex, rough=0.45)
    trim = material("Trim", "F4F1E8", rough=0.6)
    glass = material("Glass", "23283A", rough=0.15)
    wheel = material("Wheel", "1E2128", rough=0.8)
    arrow = material("Arrow", "FFFFFF", rough=0.5)
    light = material("Light", "FFF3B0", rough=0.3)

    parts = []
    z0 = GROUND_CLEAR
    # main body, slightly narrower at the bottom for a chunky toy feel
    parts.append(box("body", (WIDTH, L, BODY_H), (0, 0, z0 + BODY_H / 2), body_mat, bevel=0.12))
    # roof cap
    parts.append(box("roof", (WIDTH * 0.92, L * 0.94, 0.16),
                     (0, 0, z0 + BODY_H + 0.05), body_mat, bevel=0.06))
    # side windows: one strip per side, split into panes by length
    panes = {"car": 1, "minibus": 2, "bus": 3}[kind]
    pane_len = (L * 0.62) / panes
    for side in (-1, 1):
        for i in range(panes):
            y = -L * 0.31 + pane_len * (i + 0.5) - L * 0.03
            parts.append(box("win", (0.06, pane_len * 0.8, 0.28),
                             (side * (WIDTH / 2), y, z0 + BODY_H * 0.62), glass, bevel=0.02))
    # windscreen (front = +Y) and rear window
    parts.append(box("windscreen", (WIDTH * 0.78, 0.06, 0.3),
                     (0, L / 2, z0 + BODY_H * 0.62), glass, bevel=0.02))
    parts.append(box("rear", (WIDTH * 0.7, 0.06, 0.24),
                     (0, -L / 2, z0 + BODY_H * 0.6), glass, bevel=0.02))
    # bumpers
    for y in (L / 2, -L / 2):
        parts.append(box("bumper", (WIDTH * 0.96, 0.1, 0.12), (0, y, z0 + 0.1), trim, bevel=0.03))
    # headlights
    for x in (-0.3, 0.3):
        parts.append(box("lamp", (0.16, 0.06, 0.1), (x, L / 2 + 0.02, z0 + 0.3), light, bevel=0.02))
    # wheels: two axles for car, three for bus
    axles = {"car": [L * 0.28, -L * 0.28], "minibus": [L * 0.33, -L * 0.33],
             "bus": [L * 0.36, 0.0, -L * 0.36]}[kind]
    for y in axles:
        for x in (-WIDTH / 2 + 0.02, WIDTH / 2 - 0.02):
            parts.append(cylinder("wheel", 0.17, 0.14, (x, y, 0.17),
                                  (0, math.pi / 2, 0), wheel))
    # roof decal
    if mystery:
        q = text_mesh("q", "?", 0.95, 0.05, arrow)
        q.location = (0, 0, z0 + BODY_H + 0.13)
        parts.append(q)
    else:
        a = arrow_mesh("arrow", min(L * 0.6, 1.6), 0.6, 0.05, arrow)
        a.location = (0, 0, z0 + BODY_H + 0.13)
        parts.append(a)
    v = join(parts, name)
    v.location = (0, 0, 0)
    return v


def build_passenger(hexcol, name):
    body = material("Body_" + name, hexcol, rough=0.5)
    parts = [
        sphere("head", 0.19, (0, 0, 0.62), body),
        box("torso", (0.3, 0.22, 0.34), (0, 0, 0.32), body, bevel=0.14, segments=4),
        box("legs", (0.26, 0.2, 0.16), (0, 0, 0.09), body, bevel=0.07),
    ]
    for x in (-0.19, 0.19):
        parts.append(box("arm", (0.09, 0.09, 0.28), (x, 0, 0.33), body, bevel=0.045))
    return join(parts, name)


def build_slot(name, locked=False):
    asphalt = material("Slot", "5E6474", rough=0.9)
    dash = material("SlotDash", "9FE07A" if locked else "C9CED9", rough=0.8)
    parts = [box("pad", (1.3, 2.3, 0.06), (0, 0, 0.03), asphalt, bevel=0.03)]
    # border: four thin bars, dashed look for the locked slot
    t = 0.08
    segs = 5 if locked else 1
    for sx in (-1, 1):
        for i in range(segs):
            ln = 2.3 / segs * (0.6 if locked else 1.0)
            y = -1.15 + 2.3 / segs * (i + 0.5)
            parts.append(box("edge", (t, ln, 0.03), (sx * 0.61, y, 0.075), dash, bevel=0))
    for sy in (-1, 1):
        parts.append(box("edge", (1.3, t, 0.03), (0, sy * 1.11, 0.075), dash, bevel=0))
    if locked:
        parts.append(box("plus_h", (0.5, 0.12, 0.04), (0, 0, 0.08), dash, bevel=0.02))
        parts.append(box("plus_v", (0.12, 0.5, 0.04), (0, 0, 0.08), dash, bevel=0.02))
    return join(parts, name)


def build_tunnel(name):
    wall = material("Tunnel", "6C7386", rough=0.85)
    dark = material("TunnelHole", "1B1E27", rough=1.0)
    arrow = material("Arrow", "FFFFFF", rough=0.5)
    parts = [
        box("arch", (1.2, 0.9, 0.9), (0, 0, 0.45), wall, bevel=0.15, segments=4),
        box("hole", (0.9, 0.3, 0.6), (0, 0.4, 0.35), dark, bevel=0.06),
    ]
    a = arrow_mesh("arrow", 0.5, 0.36, 0.04, arrow)
    a.location = (0, -0.05, 0.92)
    parts.append(a)
    return join(parts, name)


# ------------------------------------------------------------------ export
def export(obj, name):
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, name + ".glb"),
                              use_selection=True, export_apply=True)
    bpy.ops.export_scene.fbx(filepath=os.path.join(OUT, name + ".fbx"),
                             use_selection=True, apply_scale_options="FBX_SCALE_ALL",
                             mesh_smooth_type="FACE", path_mode="STRIP")


def main():
    reset_scene()
    made = []
    x = 0.0
    row_gap = 5.2

    # Vehicle catalogue: every length in every colour, laid out in a grid.
    for ci, (cname, chex) in enumerate(PALETTE.items()):
        for li, kind in enumerate(LENGTHS):
            v = build_vehicle(kind, chex, f"{kind}_{cname}")
            v.location = (ci * 1.7, li * row_gap, 0)
            made.append(v)
    # Mystery variants in black
    for li, kind in enumerate(LENGTHS):
        v = build_vehicle(kind, "15171C", f"{kind}_mystery", mystery=True)
        v.location = (len(PALETTE) * 1.7, li * row_gap, 0)
        made.append(v)
    # Passengers
    for ci, (cname, chex) in enumerate(PALETTE.items()):
        p = build_passenger(chex, f"passenger_{cname}")
        p.location = (ci * 0.6, -3.2, 0)
        made.append(p)
    # Slots and tunnel
    s = build_slot("slot_open");           s.location = (7.0, -3.4, 0); made.append(s)
    s2 = build_slot("slot_locked", True);   s2.location = (8.6, -3.4, 0); made.append(s2)
    t = build_tunnel("tunnel");            t.location = (10.4, -3.4, 0); made.append(t)

    for o in made:
        export(o, o.name)

    render_scene(target=(7.2, 2.6, 0), ortho=22, res=(1600, 1100),
                 ground_center=(7, 3), filename="preview.png",
                 tilt=50, yaw=-18)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, "asset_kit.blend"))
    print(f"exported {len(made)} objects to {OUT}")


def render_scene(target, ortho, res, ground_center, filename, tilt=50, yaw=-18):
    """Ground plane, sun, ortho camera, saturated colour management, render."""
    from mathutils import Euler
    scene = bpy.context.scene
    ground = material("Ground", "D5D8E0", rough=1.0)
    bpy.ops.mesh.primitive_plane_add(size=120, location=(ground_center[0], ground_center[1], 0))
    bpy.context.object.data.materials.append(ground)

    bpy.ops.object.light_add(type="SUN", location=(0, 0, 10))
    sun = bpy.context.object
    sun.data.energy = 2.6
    sun.data.angle = math.radians(6)
    sun.rotation_euler = (math.radians(36), math.radians(-16), math.radians(28))

    bpy.ops.object.camera_add()
    cam = bpy.context.object
    cam.data.type = "ORTHO"
    cam.data.ortho_scale = ortho
    rot = Euler((math.radians(tilt), 0, math.radians(yaw)), "XYZ")
    cam.rotation_euler = rot
    # camera looks down its local -Z, so back off along local +Z from the target
    cam.location = Vector(target) + rot.to_quaternion() @ Vector((0, 0, 60))
    scene.camera = cam

    world = bpy.data.worlds.new("W")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    bg.inputs["Color"].default_value = (0.86, 0.9, 1.0, 1)
    bg.inputs["Strength"].default_value = 1.0

    scene.view_settings.view_transform = "Standard"
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x, scene.render.resolution_y = res
    scene.render.filepath = os.path.join(OUT, filename)
    bpy.ops.render.render(write_still=True)


# --------------------------------------------------------------- mock level
def heart_mask(w, h):
    """Boolean grid in the shape of a heart, like the app's showcase level."""
    mask = [[False] * w for _ in range(h)]
    for j in range(h):
        for i in range(w):
            x = (i + 0.5) / w * 2.6 - 1.3
            y = (j + 0.5) / h * 2.6 - 1.05
            mask[j][i] = (x * x + y * y - 1) ** 3 - x * x * y ** 3 < 0
    return mask


def pack_vehicles(mask, rng):
    """Greedy jam packing: returns list of (kind, cell_x, cell_y, dir)."""
    h, w = len(mask), len(mask[0])
    free = [[mask[j][i] for i in range(w)] for j in range(h)]
    placed = []
    kinds = list(LENGTHS)
    for j in range(h):
        for i in range(w):
            if not free[j][i]:
                continue
            options = [(k, d) for k in kinds for d in ("N", "S", "E", "W")]
            rng.shuffle(options)
            options.sort(key=lambda kd: -LENGTHS[kd[0]][0])  # long first
            for kind, d in options:
                n = int(LENGTHS[kind][0])
                cells = [(i, j + t) if d in "NS" else (i + t, j) for t in range(n)]
                if all(0 <= cx < w and 0 <= cy < h and free[cy][cx] for cx, cy in cells):
                    for cx, cy in cells:
                        free[cy][cx] = False
                    placed.append((kind, i, j, d, cells))
                    break
    return placed


def build_level_mockup(seed=7):
    """A full board: heart-shaped jam, passenger queue, slot row with VIP."""
    import random
    rng = random.Random(seed)
    reset_scene()
    colours = list(PALETTE.items())
    mask = heart_mask(13, 12)
    cell = 1.05
    heading = {"N": 0, "S": math.pi, "E": -math.pi / 2, "W": math.pi / 2}
    for idx, (kind, i, j, d, cells) in enumerate(pack_vehicles(mask, rng)):
        cname, chex = rng.choice(colours)
        mystery = rng.random() < 0.08
        v = build_vehicle(kind, "15171C" if mystery else chex,
                          f"jam_{idx}", mystery=mystery)
        cx = sum(c[0] for c in cells) / len(cells)
        cy = sum(c[1] for c in cells) / len(cells)
        v.location = (cx * cell, cy * cell, 0)
        v.rotation_euler = (0, 0, heading[d])

    # slot row above the jam: VIP + 4 open + 3 locked
    y_slots = 14.5
    gold = material("Vip", "D9B23A", rough=0.5)
    for k in range(8):
        x = 0.4 + k * 1.55
        if k == 0:
            s = box("vip", (1.3, 2.3, 0.08), (x, y_slots, 0.04), gold, bevel=0.04)
        else:
            s = build_slot(f"slot_{k}", locked=k >= 5)
            s.location = (x, y_slots, 0)
    # two parked vehicles being boarded
    v = build_vehicle("car", PALETTE["pink"], "parked_a"); v.location = (0.4 + 1 * 1.55, y_slots, 0)
    v = build_vehicle("minibus", PALETTE["green"], "parked_b"); v.location = (0.4 + 2 * 1.55, y_slots, 0)

    # passenger queue: a winding rope above the slots, in colour runs
    runs = [("green", 6), ("pink", 5), ("blue", 8), ("red", 4), ("yellow", 7),
            ("purple", 6), ("cyan", 5), ("orange", 6), ("blue", 5)]
    path = []
    n_total = sum(n for _, n in runs)
    for t in range(n_total):
        u = t / n_total
        # serpentine across three rows
        row = int(u * 3)
        s = (u * 3 - row)
        x = 0.6 + s * 10.4 if row % 2 == 0 else 11.0 - s * 10.4
        path.append((x, y_slots + 2.4 + row * 1.2))
    t = 0
    for cname, n in runs:
        for _ in range(n):
            p = build_passenger(PALETTE[cname], f"q_{t}")
            px, py = path[t]
            p.location = (px + rng.uniform(-0.08, 0.08), py + rng.uniform(-0.1, 0.1), 0)
            p.scale = (0.9, 0.9, 0.9)
            t += 1

    render_scene(target=(5.8, 9.6, 0), ortho=26, res=(1100, 1600),
                 ground_center=(6, 9), filename="level_mockup.png",
                 tilt=42, yaw=0)


if __name__ == "__main__":
    main()
    build_level_mockup()
