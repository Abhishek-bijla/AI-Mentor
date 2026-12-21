"""Build and export the MentorOS spur gear model in a disposable Blender scene."""
from math import acos, atan2, cos, pi, sin, tan, tau
from pathlib import Path

import bmesh
import bpy
from mathutils import Vector


def material(name, color, metal, roughness):
    result = bpy.data.materials.new(name)
    result.use_nodes = True
    result.diffuse_color = (*color, 1)
    shader = next(node for node in result.node_tree.nodes if node.type == "BSDF_PRINCIPLED")
    shader.inputs["Base Color"].default_value = result.diffuse_color
    shader.inputs["Metallic"].default_value = metal
    shader.inputs["Roughness"].default_value = roughness
    return result


def xyz(x, y, depth):
    # glTF's Y-up conversion puts the gear faces in its XY plane.
    return (x, -depth, y)


def finish(obj, name, parent, position, materials, bevel):
    obj.name = name
    obj.parent = parent
    obj.location = xyz(*position)
    for item in materials:
        obj.data.materials.append(item)
    if bevel:
        modifier = obj.modifiers.new("Machined edge breaks", "BEVEL")
        modifier.width = bevel
        modifier.segments = 3
        modifier.limit_method = "ANGLE"
    normal = obj.modifiers.new("Weighted surface normals", "WEIGHTED_NORMAL")
    normal.keep_sharp = True
    return obj


def mesh(name, parent, position, vertices, faces, materials, bevel=0):
    data = bpy.data.meshes.new(name)
    data.from_pydata(vertices, [], faces)
    data.update()
    bm = bmesh.new()
    bm.from_mesh(data)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    bm.to_mesh(data)
    bm.free()
    obj = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(obj)
    return finish(obj, name, parent, position, materials, bevel)


def circle(radius, count):
    return [(radius * cos(tau * i / count), radius * sin(tau * i / count)) for i in range(count)]


def ring(name, parent, pos, outline, inner, depth, finish_mats, bevel):
    count = len(outline)
    values = [xyz(x, y, z) for z in (0, depth) for path in (outline, inner) for x, y in path]
    faces = []
    for i in range(count):
        j = (i + 1) % count
        faces.extend([
            (i, j, j + 2 * count, i + 2 * count),
            (i + count, i + 3 * count, j + 3 * count, j + count),
            (i, i + count, j + count, j),
            (i + 2 * count, j + 2 * count, j + 3 * count, i + 3 * count),
        ])
    obj = mesh(name, parent, pos, values, faces, finish_mats, bevel)
    for index, face in enumerate(obj.data.polygons):
        if len(finish_mats) > 1 and index % 4 >= 2:
            face.material_index = 1
        face.use_smooth = index % 4 < 2
    return obj


def collar(name, parent, pos, outer, inner, depth, materials, bevel=0.012):
    count = 32 if outer < 0.36 else 64
    return ring(name, parent, pos, circle(outer, count), circle(inner, count), depth, materials, bevel)


def cylinder(name, parent, pos, radius, length, mat, sides=48, bevel=0.014):
    bpy.ops.mesh.primitive_cylinder_add(vertices=sides, radius=radius, depth=length, rotation=(pi / 2, 0, 0))
    obj = finish(bpy.context.object, name, parent, pos, [mat], bevel)
    for poly in obj.data.polygons:
        poly.use_smooth = len(poly.vertices) == 4 and sides > 8
    return obj


def box(name, parent, pos, dimensions, mat, bevel=0.035):
    bpy.ops.mesh.primitive_cube_add(size=1)
    obj = bpy.context.object
    # Apply dimensions to vertices so bevel widths use scene units.
    for vertex in obj.data.vertices:
        for axis, size in enumerate((dimensions[0], dimensions[2], dimensions[1])):
            vertex.co[axis] *= size
    return finish(obj, name, parent, pos, [mat], bevel)


def root(name, position=(0, 0, 0), parent=None):
    obj = bpy.data.objects.new(name, None)
    bpy.context.collection.objects.link(obj)
    obj.parent = parent
    obj.location = xyz(*position)
    return obj


def involute_outline(teeth, pitch):
    module = 0.1
    pressure = pi / 9
    step = tau / teeth
    base = pitch * cos(pressure)
    outer = pitch + module
    foot = pitch - 1.25 * module
    start = max(foot, base)

    def angle(radius):
        t = acos(base / radius)
        return step / 4 + tan(pressure) - pressure - tan(t) + t

    profile = []
    for i in range(teeth):
        values = [(foot, -angle(start))]
        flank = [(start + (outer - start) * j / 12) for j in range(13)]
        values += [(r, -angle(r)) for r in flank if r > foot + 1e-7]
        values += [(outer, angle(outer) * (j / 4 - 1)) for j in range(1, 9)]
        values += [(r, angle(r)) for r in reversed(flank[:-1]) if r > foot + 1e-7]
        gap = (step - 2 * angle(start)) / 6
        values += [(foot, angle(start) + gap * j) for j in range(6)]
        profile.extend((r * cos(i * step + a), r * sin(i * step + a)) for r, a in values)
    return profile


def radial_hole(obj, parent, x, y, radius):
    tool = cylinder("Temporary drill", parent, (x, y, 0), radius, 0.8, steel, 40, 0)
    # Apply the cut before the bevel so the bore edges are chamfered too.
    for m in tuple(tool.modifiers):
        tool.modifiers.remove(m)
    cutter = obj.modifiers.new("Drilled lightening bore", "BOOLEAN")
    cutter.operation = "DIFFERENCE"
    cutter.object = tool
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_move_to_index(modifier=cutter.name, index=0)
    bpy.ops.object.modifier_apply(modifier=cutter.name)
    bpy.data.objects.remove(tool, do_unlink=True)


def bolt(parent, x, y, z, radius):
    collar("Hardened washer", parent, (x, y, z), radius * 1.43, radius * 0.66, 0.03, [steel], 0.005)
    cylinder("Hex-head fastener", parent, (x, y, z + 0.067), radius, 0.083, zinc, 6, 0.009)


def build_rotor(name, center, teeth, rim, face, web):
    rotor = root(name, (center, 0, 0), assembly)
    pitch = 0.05 * teeth
    outer = involute_outline(teeth, pitch)
    ring_inner = pitch - (0.35 if teeth == 20 else 0.47)
    bore = 0.235
    inner = [(ring_inner * cos(atan), ring_inner * sin(atan)) for atan in
             (atan2(y, x) for x, y in outer)]
    ring("Cut involute teeth and rim", rotor, (0, 0, -0.2), outer, inner, 0.4, [rim, face], 0.019)
    disk = collar("Recessed gear web", rotor, (0, 0, -0.113), ring_inner + 0.018, bore, 0.226, [web, face])
    if teeth == 40:
        for i in range(6):
            phase = tau * i / 6 + pi / 6
            x, y = 1.0 * cos(phase), 1.0 * sin(phase)
            radial_hole(disk, rotor, x, y, 0.278)
            collar("Polished counterbore", rotor, (x, y, 0.11), 0.325, 0.278, 0.011, [rim], 0.004)
    collar("Turned outer shoulder", rotor, (0, 0, 0.178), ring_inner + 0.055, ring_inner - 0.04, 0.035, [face])
    collar("Keyed center hub", rotor, (0, 0, -0.26), 0.37 if teeth == 20 else 0.48, bore, 0.57, [rim, face], 0.022)
    collar("Retaining shoulder", rotor, (0, 0, 0.315), 0.302, bore, 0.046, [steel], 0.008)
    cylinder("Turned shaft", rotor, (0, 0, -0.20), 0.232, 1.9, steel)
    cylinder("Shaft end face", rotor, (0, 0, 0.765), 0.182, 0.05, zinc)
    collar("Shaft retaining ring", rotor, (0, 0, 0.72), 0.246, 0.208, 0.021, [dark], 0.004)
    box("Shaft key", rotor, (0.216, 0, 0.49), (0.08, 0.081, 0.32), zinc, 0.006)
    for sign in (-1, 1):
        for radius in (ring_inner + 0.083, ring_inner + 0.126):
            collar("Turning witness groove", rotor, (0, 0, 0.197 * sign - 0.004), radius, radius - 0.008, 0.01, [web], 0.002)
    box("Rotation witness mark", rotor, (ring_inner - 0.13 if teeth == 20 else ring_inner + 0.108, 0, 0.209 if teeth == 40 else 0.12),
        (0.18, 0.04, 0.015), paint_mark, 0.004)

    collar("Bearing cartridge", assembly, (center, 0, -1.0), 0.62, 0.234, 0.51, [enamel, enamel], 0.027)
    collar("Bearing outer race", assembly, (center, 0, -0.545), 0.51, 0.255, 0.105, [steel, zinc])
    collar("Bearing seal", assembly, (center, 0, -0.442), 0.435, 0.267, 0.03, [dark], 0.009)
    collar("Bearing inner race", assembly, (center, 0, -0.409), 0.292, 0.233, 0.083, [steel], 0.01)
    for i in range(4):
        phase = tau * i / 4 + pi / 4
        bolt(assembly, center + 0.511 * cos(phase), 0.511 * sin(phase), -0.494, 0.045)
    return rotor


def build_frame():
    box("Upper cast bridge", assembly, (0.15, 0.48, -1.06), (6.65, 0.48, 0.4), enamel)
    box("Lower cast bridge", assembly, (0.15, -0.46, -1.06), (6.65, 0.48, 0.4), enamel)
    for x in (-2.9, -0.9, 0.25, 2.78):
        box("Cast reinforcement rib", assembly, (x, -0.09, -1.15), (0.32, 1.23, 0.43), enamel)
    for x in (-2.5, 2.56):
        box("Upright casting", assembly, (x, -1.53, -1.18), (0.44, 2.3, 0.83), enamel, 0.075)
        box("Cast mounting foot", assembly, (x, -2.34, -0.48), (1.23, 0.27, 2.51), enamel, 0.063)
        box("Vibration isolator", assembly, (x, -2.515, -0.48), (1.19, 0.12, 2.44), dark, 0.033)
        box("Machined outer rail", assembly, (x, -1.58, -0.745), (0.065, 1.55, 0.055), zinc, 0.014)
        for offset in (-0.42, 0.42):
            foot = root("Vertical foundation anchors", (x + offset, -2.205, 0.55), assembly)
            foot.rotation_euler.x = -pi / 2
            bolt(foot, 0, 0, 0, 0.107)


def save_source(source_path):
    bpy.ops.object.select_all(action="DESELECT")
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == "VIEW_3D":
                view = area.spaces.active
                view.shading.color_type = "MATERIAL"
                if view.region_3d:
                    view.region_3d.view_perspective = "PERSP"
                    view.region_3d.view_location = xyz(0, -0.1, -0.3)
                    view.region_3d.view_rotation = Vector((-3.7, 10.1, -2.8)).to_track_quat("-Z", "Y")
                    view.region_3d.view_distance = 10.5
    bpy.ops.wm.save_as_mainfile(filepath=str(Path(source_path)), copy=True)


def make(output_dir, source_path):
    global assembly, steel, zinc, dark, enamel, paint_mark
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    bpy.context.scene.name = "MentorOS Spur Gear Transmission"
    steel = material("Ground bearing steel", (0.53, 0.58, 0.63), 0.94, 0.24)
    zinc = material("Polished zinc fasteners", (0.62, 0.64, 0.65), 0.89, 0.24)
    dark = material("Rubber seals and oxidized steel", (0.025, 0.032, 0.037), 0.14, 0.57)
    enamel = material("Blue enamel cast iron", (0.028, 0.137, 0.158), 0.3, 0.4)
    paint_mark = material("Inspection paint", (0.94, 0.72, 0.21), 0.02, 0.41)
    bronze = material("Cut phosphor bronze", (0.70, 0.39, 0.14), 0.94, 0.28)
    bronze_face = material("Turned phosphor bronze", (0.79, 0.49, 0.23), 0.9, 0.37)
    bronze_web = material("Recessed bronze", (0.46, 0.245, 0.083), 0.83, 0.46)
    steel_rim = material("Cut alloy steel", (0.31, 0.36, 0.40), 0.96, 0.23)
    steel_face = material("Turned alloy steel", (0.40, 0.46, 0.49), 0.93, 0.33)
    steel_web = material("Recessed shot-blasted web", (0.175, 0.205, 0.23), 0.78, 0.53)

    assembly = root("MentorOS_Transmission")
    build_frame()
    build_rotor("Driver_Rotor", -1.85, 20, bronze, bronze_face, bronze_web)
    driven = build_rotor("Driven_Rotor", 1.15, 40, steel_rim, steel_face, steel_web)
    # Save neutral pivots to the web asset. The viewer sets the tooth-to-gap phase.
    bpy.ops.object.select_all(action="DESELECT")
    for part in [assembly, *assembly.children_recursive]:
        part.select_set(True)
    bpy.context.view_layer.objects.active = assembly

    output_dir = Path(output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=str(output_dir / "spur-transmission.glb"), export_format="GLB",
                              use_selection=True, export_apply=True, export_animations=False,
                              export_extras=False,
                              export_image_format="AUTO")
    driven.rotation_euler.y = -(pi - pi / 40)
    if source_path:
        save_source(source_path)
    print(f"Exported {len(assembly.children_recursive)} parts under {assembly.name}")

if __name__ == "__main__":
    import sys

    args = sys.argv[sys.argv.index("--") + 1:]
    make(args[0], args[1] if len(args) > 1 else None)

