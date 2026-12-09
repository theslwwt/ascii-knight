"""Turns a model (FBX or GLB) into the triangle list the scene reads.

    blender --factory-startup -b -P tools/bl_export.py -- <in.fbx|in.glb|suzanne> <out.json> [yaw degrees] [sharp angle] [max triangles]

All meshes are joined, triangulated and welded; the result stands on y = 0, is centred on the vertical axis
and is one unit tall. Axes of the scene: x to the right, y up, z towards the eye (the front of the part).
A model whose front is on +X comes out facing the eye; `yaw` turns it further about the vertical axis when a part needs it.
Normals are smooth inside the sharp angle and split beyond it, so creases stay creases.
Prints one line of facts as JSON.
"""
import json
import math
import sys

import bmesh
import bpy

args = sys.argv[sys.argv.index("--") + 1:]
src, out = args[0], args[1]
yaw = math.radians(float(args[2])) if len(args) > 2 else 0.0
sharp = math.radians(float(args[3])) if len(args) > 3 else 42.0 * math.pi / 180
max_tris = int(args[4]) if len(args) > 4 else 0

for o in list(bpy.data.objects):
    bpy.data.objects.remove(o, do_unlink=True)

low = src.lower()
if low == "suzanne":
    bpy.ops.mesh.primitive_monkey_add()
    bpy.context.object.rotation_euler = (0, 0, math.radians(90))      # her face on +X, like the models this was written for
elif low.endswith(".fbx"):
    bpy.ops.import_scene.fbx(filepath=src)
elif low.endswith((".glb", ".gltf")):
    bpy.ops.import_scene.gltf(filepath=src)
else:
    sys.exit("unknown model type: " + src)

meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
if not meshes:
    sys.exit("no mesh in " + src)
bpy.ops.object.select_all(action="DESELECT")
for o in meshes:
    o.select_set(True)
bpy.context.view_layer.objects.active = meshes[0]
if len(meshes) > 1:
    bpy.ops.object.join()
ob = bpy.context.view_layer.objects.active
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
me = ob.data

if max_tris:
    # thin the mesh out when the scene cannot afford all of it (the scene draws on the processor)
    now = sum(len(f.vertices) - 2 for f in me.polygons)
    if now > max_tris:
        mod = ob.modifiers.new("thin", "DECIMATE")
        mod.ratio = max_tris / now
        mod.use_collapse_triangulate = True
        bpy.ops.object.modifier_apply(modifier=mod.name)
        me = ob.data

bm = bmesh.new()
bm.from_mesh(me)
size = max((max(v.co[k] for v in bm.verts) - min(v.co[k] for v in bm.verts)) for k in range(3))
quads = sum(1 for f in bm.faces if len(f.verts) == 4)
faces_in = len(bm.faces)
bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=size * 2e-5)
bmesh.ops.triangulate(bm, faces=bm.faces)
open_edges = sum(1 for e in bm.edges if len(e.link_faces) == 1)
loose_edges = sum(1 for e in bm.edges if len(e.link_faces) == 0)
bm.to_mesh(me)
bm.free()

me.shade_smooth()
me.set_sharp_from_angle(angle=sharp)
me.update()

cy, sy = math.cos(yaw), math.sin(yaw)


def to_scene(v):
    # Blender is z-up with the model's front on +X: scene x = Blender y, y = z, z = x; then the extra yaw
    x, y, z = v[1], v[2], v[0]
    return (x * cy + z * sy, y, -x * sy + z * cy)


pos = [to_scene(v.co) for v in me.vertices]
lo = [min(p[k] for p in pos) for k in range(3)]
hi = [max(p[k] for p in pos) for k in range(3)]
h = (hi[1] - lo[1]) or 1.0
mx, mz = (lo[0] + hi[0]) / 2, (lo[2] + hi[2]) / 2
pos = [((p[0] - mx) / h, (p[1] - lo[1]) / h, (p[2] - mz) / h) for p in pos]

# one vertex per position and normal: corners that share both are merged
normals = me.corner_normals
index = {}
P, N, I = [], [], []
for tri in me.polygons:
    for li in tri.loop_indices:
        vi = me.loops[li].vertex_index
        n = to_scene(normals[li].vector)
        key = (vi, round(n[0], 2), round(n[1], 2), round(n[2], 2))
        k = index.get(key)
        if k is None:
            k = index[key] = len(P) // 3
            P.extend(round(c, 5) for c in pos[vi])
            N.extend(round(c, 3) for c in n)
        I.append(k)

# which connected piece of the model every triangle belongs to (0 = the largest): a plume, a rivet or a gem
# comes as a piece of its own, and the scene colours and moves the pieces separately
parent = list(range(len(me.vertices)))


def find(a):
    while parent[a] != a:
        parent[a] = parent[parent[a]]
        a = parent[a]
    return a


for tri in me.polygons:
    v = tri.vertices
    a = find(v[0])
    parent[find(v[1])] = a
    parent[find(v[2])] = a
roots = {}
for tri in me.polygons:
    roots.setdefault(find(tri.vertices[0]), []).append(tri.index)
order = sorted(roots.values(), key=len, reverse=True)[:255]
comp_of = {}
comps = []
for ci, tl in enumerate(order):
    pts = [pos[vi] for ti in tl for vi in me.polygons[ti].vertices]
    comps.append({"tris": len(tl), "lo": [round(min(q[k] for q in pts), 3) for k in range(3)],
                  "hi": [round(max(q[k] for q in pts), 3) for k in range(3)]})
    for ti in tl:
        comp_of[ti] = ci
C = [comp_of.get(tri.index, len(order) - 1) for tri in me.polygons]

bbox = [[round((lo[0] - mx) / h, 4), 0.0, round((lo[2] - mz) / h, 4)],
        [round((hi[0] - mx) / h, 4), 1.0, round((hi[2] - mz) / h, 4)]]
facts = {"faces_in": faces_in, "quads_in": quads, "tris": len(I) // 3,
         "verts": len(P) // 3, "open_edges": open_edges, "loose_edges": loose_edges, "bbox": bbox,
         "pieces": [c["tris"] for c in comps[:12]]}
with open(out, "w", encoding="utf-8") as f:
    json.dump({**facts, "comps": comps, "p": P, "n": N, "i": I, "c": C}, f, separators=(",", ":"))
print("FACTS " + json.dumps(facts))
