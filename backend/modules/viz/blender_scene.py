"""TRUSTED Blender template (runs inside Blender: blender -b --python blender_scene.py -- spec.json out_file).

It reads a JSON spec that the backend already validated (parts made of a fixed set of primitives, numbers and colors)
and builds the scene with allowlisted bpy operations only. No code from the LLM or the learner is ever executed here.
Prints MENTOROS_PROGRESS <0..1> <message> lines for the job queue."""
import json
import math
import re
import sys

import bpy  # type: ignore  # available inside Blender
from mathutils import Euler, Matrix, Vector  # type: ignore

HEX = re.compile(r"^#[0-9a-fA-F]{6}$")
SHAPES = {"box", "sphere", "cylinder", "cone", "torus"}


def progress(p, msg):
    print(f"MENTOROS_PROGRESS {p:.3f} {msg}", flush=True)


def num(v, lo=-100.0, hi=100.0, default=0.0):
    try:
        f = float(v)
    except (TypeError, ValueError):
        return default
    if f != f:
        return default
    return max(lo, min(hi, f))


def vec3(v):
    v = list(v)[:3] + [0, 0, 0]
    return [num(v[0]), num(v[1]), num(v[2])]


def color(h):
    h = h if isinstance(h, str) and HEX.match(h) else "#999999"
    return tuple(int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)) + (1.0,)


def main():
    argv = sys.argv[sys.argv.index("--") + 1:]
    spec_path, out_path = argv[0], argv[1]
    with open(spec_path, encoding="utf-8") as f:
        spec = json.load(f)
    quality = spec.get("quality") if spec.get("quality") in ("low", "medium", "high") else "low"
    kind = "mp4" if spec.get("kind") == "mp4" else "png"
    force_wb = bool(spec.get("force_workbench"))
    parts = [p for p in spec.get("parts", []) if isinstance(p, dict) and p.get("shape") in SHAPES][:60]
    progress(0.02, "Building scene")

    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    seg = {"low": 16, "medium": 32, "high": 64}[quality]

    # Build in MentorOS/Three.js coordinates (y-up) under a parent rotated +90° about X, so Blender (z-up) shows the
    # same picture as the in-app 3D view: (x, y, z)_three -> (x, -z, y)_blender.
    bpy.ops.object.empty_add(location=(0, 0, 0))
    root = bpy.context.object
    root.name = "mentoros_root"
    root.rotation_euler = (math.pi / 2, 0, 0)
    align = Matrix.Rotation(-math.pi / 2, 4, "X")  # Blender primitives point along Z; Three.js cylinders along Y

    objs = []
    seen_labels = set()
    radius = 1.0
    for i, p in enumerate(parts):
        size = [num(s_, 0.01, 50, 1) for s_ in list(p.get("size", [1]))[:3]] or [1.0]
        pos = Vector(vec3(p.get("position", [0, 0, 0])))
        rot = vec3(p.get("rotation", [0, 0, 0]))
        shape = p["shape"]
        half = 0.5
        if shape == "box":
            w, h, d = (size + [size[0]] * 3)[:3]
            bpy.ops.mesh.primitive_cube_add(size=1)
            bpy.context.object.scale = (w, h, d)
            half = h / 2
        elif shape == "sphere":
            bpy.ops.mesh.primitive_uv_sphere_add(radius=size[0], segments=seg, ring_count=seg // 2)
            half = size[0]
        elif shape in ("cylinder", "cone"):
            r, h = (size + [1.0])[:2]
            if shape == "cylinder":
                bpy.ops.mesh.primitive_cylinder_add(radius=r, depth=h, vertices=seg)
            else:
                bpy.ops.mesh.primitive_cone_add(radius1=r, depth=h, vertices=seg)
            half = h / 2
        else:
            r, t_ = (size + [0.25])[:2]
            bpy.ops.mesh.primitive_torus_add(major_radius=r, minor_radius=t_, major_segments=seg, minor_segments=seg // 2)
            half = t_
        o = bpy.context.object
        o.name = str(p.get("id", f"part{i}"))[:40]
        rot_m = Euler(rot, "XYZ").to_matrix().to_4x4()
        if shape in ("cylinder", "cone"):
            rot_m = rot_m @ align
        scale = o.scale.copy()
        o.parent = root
        o.matrix_parent_inverse = Matrix.Identity(4)
        o.matrix_basis = Matrix.Translation(pos) @ rot_m @ Matrix.Diagonal(scale.to_4d())
        m_spec = p.get("material") if isinstance(p.get("material"), dict) else {}
        metal = num(m_spec.get("metalness", 0.1), 0, 1, 0.1)
        rough = num(m_spec.get("roughness", 0.6), 0, 1, 0.6)
        alpha = num(m_spec.get("opacity", 1.0), 0.05, 1, 1.0)
        mat = bpy.data.materials.new(o.name + "_mat")
        mat.diffuse_color = color(p.get("color"))[:3] + (alpha,)
        mat.metallic, mat.roughness = metal, rough
        mat.use_nodes = True
        bsdf = mat.node_tree.nodes.get("Principled BSDF")
        if bsdf:
            bsdf.inputs["Base Color"].default_value = color(p.get("color"))
            bsdf.inputs["Metallic"].default_value = metal
            bsdf.inputs["Roughness"].default_value = rough
            bsdf.inputs["Alpha"].default_value = alpha
            em = m_spec.get("emissive")
            if isinstance(em, str) and HEX.match(em):
                for key in ("Emission Color", "Emission"):
                    if key in bsdf.inputs:
                        bsdf.inputs[key].default_value = color(em)
                        break
                if "Emission Strength" in bsdf.inputs:
                    bsdf.inputs["Emission Strength"].default_value = 2.0
        if alpha < 1.0:
            for attr, val in (("blend_method", "BLEND"), ("surface_render_method", "BLENDED")):
                try:
                    setattr(mat, attr, val)
                except (AttributeError, TypeError):
                    pass
        o.data.materials.append(mat)
        if quality != "low" and p.get("smooth", True):
            for poly in o.data.polygons:
                poly.use_smooth = True
            bev = o.modifiers.new("bevel", "BEVEL")
            bev.width, bev.segments = 0.02, 2
            try:
                bev.limit_method = "ANGLE"
            except (AttributeError, TypeError):
                pass
        ex = Vector(vec3(p.get("explode", [0, 0, 0])))
        # label floats above the part (in y-up space), follows it when exploded; repeated names labeled once
        label_name = str(p.get("name", o.name))[:40]
        if label_name in seen_labels:
            ex = Vector(vec3(p.get("explode", [0, 0, 0])))
            objs.append((o, pos, ex, None, None))
            radius = max(radius, (pos + ex * 0.85).length + max(size) * 0.8)
            continue
        seen_labels.add(label_name)
        bpy.ops.object.text_add()
        t = bpy.context.object
        t.data.body = label_name
        t.data.size = 0.18
        t.data.align_x = "CENTER"
        tm = bpy.data.materials.new(o.name + "_label")
        tm.diffuse_color = (1, 1, 1, 1)
        tm.use_nodes = True
        tb = tm.node_tree.nodes.get("Principled BSDF")
        if tb:
            tb.inputs["Base Color"].default_value = (1, 1, 1, 1)
            for key in ("Emission Color", "Emission"):
                if key in tb.inputs:
                    tb.inputs[key].default_value = (1, 1, 1, 1)
                    break
            if "Emission Strength" in tb.inputs:
                tb.inputs["Emission Strength"].default_value = 1.5
        t.data.materials.append(tm)
        t.parent = root
        t.matrix_parent_inverse = Matrix.Identity(4)
        label_off = Vector((0, half + 0.35, 0))
        t.location = pos + label_off
        objs.append((o, pos, ex, t, label_off))
        radius = max(radius, (pos + ex * 0.85).length + max(size) * 0.8)
        progress(0.05 + 0.25 * (i + 1) / max(1, len(parts)), f"Added {t.data.body}")

    def set_explode(f):
        for o, base, ex, label, off in objs:
            o.location = base + ex * f
            if label is not None:
                label.location = base + ex * f + off

    # fit camera + ground to the real (exploded) bounding box
    set_explode(0.6 if kind == "png" else 1.0)
    bpy.context.view_layer.update()
    pts = [o.matrix_world @ Vector(c) for o, *_ in objs for c in o.bound_box]
    pts += [lab.matrix_world.translation for _, _, _, lab, _ in objs if lab is not None]
    lo = Vector((min(p_.x for p_ in pts), min(p_.y for p_ in pts), min(p_.z for p_ in pts)))
    hi = Vector((max(p_.x for p_ in pts), max(p_.y for p_ in pts), max(p_.z for p_ in pts)))
    center = (lo + hi) / 2
    radius = max((hi - lo).length / 2, 0.5)
    cam_dir = Vector(vec3(spec.get("camera", [4, 3, 5]))).normalized()
    cam_dir_b = Vector((cam_dir.x, -cam_dir.z, cam_dir.y))
    bpy.ops.object.camera_add()
    cam = bpy.context.object
    scene.camera = cam
    cam.data.lens = 50
    res_x, res_y = {"low": (640, 360), "medium": (1280, 720), "high": (1920, 1080)}[quality]
    scene.render.resolution_x, scene.render.resolution_y = res_x, res_y
    half_fov = min(cam.data.angle_x, cam.data.angle_y) / 2  # fit the narrower (vertical) field of view
    dist = radius / math.sin(half_fov) * 1.05
    cam.location = center + cam_dir_b * dist
    cam.data.clip_end = dist * 10
    bpy.ops.object.empty_add(location=center)
    target = bpy.context.object
    track = cam.constraints.new("TRACK_TO")
    track.target = target
    for _, _, _, label, _ in objs:
        if label is None:
            continue
        c = label.constraints.new("TRACK_TO")
        c.target = cam
        c.track_axis = "TRACK_Z"
        c.up_axis = "UP_Y"
    # three-point studio lighting scaled to the model
    for loc, energy, size in (((1.2, -1.0, 1.4), 900, 3.0), ((-1.4, -0.6, 0.6), 300, 4.0), ((0.0, 1.5, 1.2), 500, 2.0)):
        bpy.ops.object.light_add(type="AREA", location=center + Vector(loc) * radius * 1.6)
        light = bpy.context.object
        light.data.energy = energy * (radius / 2.5) ** 2
        light.data.size = size * radius / 2.5
        c = light.constraints.new("TRACK_TO")
        c.target = target
    world = bpy.data.worlds.new("World") if not scene.world else scene.world
    scene.world = world
    world.color = (0.05, 0.06, 0.09)
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:  # dark studio backdrop with gentle ambient fill
        bg.inputs["Color"].default_value = (0.045, 0.05, 0.065, 1)
        bg.inputs["Strength"].default_value = 1.0
    # ground plane just under the lowest part catches soft shadows
    bpy.ops.mesh.primitive_plane_add(size=radius * 12, location=(center.x, center.y, lo.z - 0.02 * radius))
    ground = bpy.context.object
    gm = bpy.data.materials.new("ground")
    gm.use_nodes = True
    gb = gm.node_tree.nodes.get("Principled BSDF")
    if gb:
        gb.inputs["Base Color"].default_value = (0.06, 0.065, 0.08, 1)
        gb.inputs["Roughness"].default_value = 0.85
    gm.diffuse_color = (0.06, 0.065, 0.08, 1)
    ground.data.materials.append(gm)

    # engine: Eevee for medium/high when available (fast on laptop GPUs); Workbench for low or as fallback
    engines = [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items]
    eevee = next((e for e in ("BLENDER_EEVEE_NEXT", "BLENDER_EEVEE") if e in engines), None)
    # medium = fast Workbench (seconds on a laptop iGPU); high = Eevee (much slower on integrated graphics)
    if quality == "high" and eevee and not force_wb:
        scene.render.engine = eevee
        ee = scene.eevee
        for attr, val in (("taa_render_samples", 64), ("use_gtao", True),
                          ("use_soft_shadows", True), ("use_shadows", True), ("use_raytracing", quality == "high")):
            try:
                setattr(ee, attr, val)
            except (AttributeError, TypeError):
                pass
    else:
        scene.render.engine = "BLENDER_WORKBENCH"
        scene.display.shading.light = "STUDIO"
        scene.display.shading.color_type = "MATERIAL"
        scene.display.shading.show_shadows = True
        scene.display.shading.show_cavity = True
        if quality == "medium":  # nicer Workbench: anti-aliasing, outline, soft shadow
            scene.display.render_aa = "16"
            scene.display.shading.show_object_outline = True
            scene.display.shading.shadow_intensity = 0.6
        scene.display.shading.show_specular_highlight = True
        scene.view_settings.view_transform = "Standard"
        scene.view_settings.exposure = 1.3
    res = {"low": (640, 360), "medium": (1280, 720), "high": (1920, 1080)}[quality]
    scene.render.resolution_x, scene.render.resolution_y = res
    scene.render.resolution_percentage = 100

    if kind == "png":
        set_explode(0.6)
        scene.render.image_settings.file_format = "PNG"
        scene.render.filepath = out_path
        progress(0.4, f"Rendering image ({scene.render.engine})")
        bpy.ops.render.render(write_still=True)
    else:
        n = {"low": 48, "medium": 96, "high": 144}[quality]
        scene.frame_start, scene.frame_end = 1, n
        scene.render.fps = 24
        for fr in range(1, n + 1):  # keyframe: explode out over first half, then orbit the camera
            scene.frame_set(fr)
            set_explode(min(1.0, (fr - 1) / max(1, n // 2)))
            for o, _, _, label, _ in objs:
                o.keyframe_insert("location")
                if label is not None:
                    label.keyframe_insert("location")
            ang = math.pi * (fr - 1) / n  # half orbit around the vertical axis
            cam.location = center + Matrix.Rotation(ang, 3, "Z") @ (cam_dir_b * dist)
            cam.keyframe_insert("location")
        try:  # Blender 4.x / 5.x video output
            scene.render.image_settings.media_type = "VIDEO"
        except (AttributeError, TypeError):
            pass
        scene.render.image_settings.file_format = "FFMPEG"
        scene.render.ffmpeg.format = "MPEG4"
        scene.render.ffmpeg.codec = "H264"
        scene.render.ffmpeg.constant_rate_factor = "MEDIUM"
        scene.render.filepath = out_path

        def on_frame(sc, *_):
            progress(0.35 + 0.6 * (sc.frame_current - sc.frame_start + 1) / n, f"Frame {sc.frame_current}/{n}")
        bpy.app.handlers.render_post.append(on_frame)
        progress(0.35, f"Rendering {n} frames ({scene.render.engine})")
        bpy.ops.render.render(animation=True)
    progress(1.0, "Done")


if __name__ == "__main__":
    main()
