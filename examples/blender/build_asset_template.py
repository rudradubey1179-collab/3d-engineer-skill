"""
Production Blender 4.1+ headless asset pipeline template.

Demonstrates:
- Metric scale (1.0 unit = 1.0 meter) and clean single-user transform apply
- Micro-bevels, Weighted Normal, Smooth by Angle, and MikkTSpace triangulation
- Dual UVs: UVMap (UV0) for PBR tiling + LightmapUV (UV1) non-overlapping
- Principled BSDF Blender 4.x+ socket names with subtle roughness breakup
- glTF Settings -> Occlusion socket wiring for packed ORM export (R=AO,G=R,B=M)
- Optional Cycles Contact AO bake (OpenImageDenoise)
- Physics collider/sensor/pivot authoring (COL_BOX_*, COL_CONVEX_*, PIVOT_*)
- Custom physics extras exported via export_extras=True

Usage:
    blender --background --python examples/blender/build_asset_template.py -- --out raw_crate.glb
"""

from __future__ import annotations

import argparse
import math
import os
import sys
from typing import Iterable

import bmesh
import bpy
from mathutils import Vector


def parse_args() -> argparse.Namespace:
    argv = sys.argv
    if "--" in argv:
        argv = argv[argv.index("--") + 1 :]
    else:
        argv = []
    parser = argparse.ArgumentParser(description="Build photorealistic physics-ready GLB asset.")
    parser.add_argument("--out", default="raw_crate.glb", help="Output uncompressed GLB path.")
    parser.add_argument("--bake-ao", action="store_true", help="Bake Cycles contact AO onto UV1.")
    parser.add_argument("--samples", type=int, default=64, help="Cycles bake sample count.")
    return parser.parse_args(argv)


def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0


def set_bsdf_input(bsdf: bpy.types.ShaderNode, name: str, value) -> bpy.types.NodeSocket:
    if name not in bsdf.inputs:
        raise KeyError(f"Expected Principled BSDF socket '{name}' not found (check Blender version).")
    sock = bsdf.inputs[name]
    sock.default_value = value
    return sock


def ensure_single_user_and_apply(obj: bpy.types.Object) -> None:
    if obj.type != "MESH" or obj.data is None:
        return
    if obj.data.users > 1:
        obj.data = obj.data.copy()
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)


def set_origin_to_bottom_center(obj: bpy.types.Object) -> None:
    ensure_single_user_and_apply(obj)
    world_corners = [obj.matrix_world @ Vector(corner) for corner in obj.bound_box]
    min_x = min(c.x for c in world_corners)
    max_x = max(c.x for c in world_corners)
    min_y = min(c.y for c in world_corners)
    max_y = max(c.y for c in world_corners)
    min_z = min(c.z for c in world_corners)
    bottom_center = Vector(((min_x + max_x) * 0.5, (min_y + max_y) * 0.5, min_z))
    offset = obj.matrix_world.inverted() @ bottom_center
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.translate(bm, verts=bm.verts, vec=-offset)
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()
    obj.location = bottom_center


def cleanup_topology(obj: bpy.types.Object) -> None:
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0001)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()


def add_hard_surface_modifiers(obj: bpy.types.Object, bevel_width: float = 0.008) -> None:
    bevel = obj.modifiers.new(name="MicroBevel", type="BEVEL")
    bevel.width = bevel_width
    bevel.segments = 2
    bevel.limit_method = "ANGLE"
    bevel.angle_limit = math.radians(30.0)
    bevel.harden_normals = False

    weighted = obj.modifiers.new(name="WeightedNormal", type="WEIGHTED_NORMAL")
    weighted.keep_sharp = True
    weighted.weight = 50

    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.shade_smooth_by_angle(angle=math.radians(35.0))

    # Apply modifiers before dual-UV unwrap & triangulation for tangent parity.
    bpy.ops.object.modifier_apply(modifier=bevel.name)
    bpy.ops.object.modifier_apply(modifier=weighted.name)

    tri = obj.modifiers.new(name="TriangulateMikk", type="TRIANGULATE")
    tri.quad_method = "BEAUTY"
    tri.ngon_method = "BEAUTY"
    tri.keep_custom_normals = True
    bpy.ops.object.modifier_apply(modifier=tri.name)


def setup_dual_uvs(obj: bpy.types.Object) -> None:
    uv_layers = obj.data.uv_layers
    while len(uv_layers) > 0:
        uv_layers.remove(uv_layers[0])
    uv0 = uv_layers.new(name="UVMap")
    uv1 = uv_layers.new(name="LightmapUV")

    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj

    # UV0: PBR mapping
    uv_layers.active = uv0
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.cube_project(cube_size=1.0)
    bpy.ops.object.mode_set(mode="OBJECT")

    # UV1: Non-overlapping AO / lightmap unwrap
    uv_layers.active = uv1
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(66.0), island_margin=0.03)
    bpy.ops.object.mode_set(mode="OBJECT")

    uv_layers.active = uv0
    uv0.active_render = True


def ensure_gltf_occlusion_group() -> bpy.types.NodeTree:
    group_name = "glTF Settings"
    if group_name in bpy.data.node_groups:
        return bpy.data.node_groups[group_name]
    group = bpy.data.node_groups.new(group_name, "ShaderNodeTree")
    group.interface.new_socket(name="Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")
    return group


def build_oak_pbr_material(name: str = "MAT_OakCrate") -> tuple[bpy.types.Material, bpy.types.ShaderNodeGroup]:
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    out.location = (600, 0)

    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (220, 0)
    set_bsdf_input(bsdf, "Base Color", (0.28, 0.16, 0.08, 1.0))
    set_bsdf_input(bsdf, "Metallic", 0.0)
    set_bsdf_input(bsdf, "Specular IOR Level", 0.45)
    set_bsdf_input(bsdf, "Coat Weight", 0.08)
    set_bsdf_input(bsdf, "Coat Roughness", 0.35)
    set_bsdf_input(bsdf, "Transmission Weight", 0.0)
    set_bsdf_input(bsdf, "Sheen Weight", 0.0)
    set_bsdf_input(bsdf, "Subsurface Weight", 0.0)
    set_bsdf_input(bsdf, "Emission Color", (0.0, 0.0, 0.0, 1.0))
    set_bsdf_input(bsdf, "Emission Strength", 0.0)

    # Break up roughness procedurally so surfaces never render flat.
    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    tex_coord.location = (-520, -140)

    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.location = (-300, -140)
    noise.inputs["Scale"].default_value = 18.0
    noise.inputs["Detail"].default_value = 6.0
    noise.inputs["Roughness"].default_value = 0.6

    map_range = nt.nodes.new("ShaderNodeMapRange")
    map_range.location = (-60, -140)
    map_range.inputs["From Min"].default_value = 0.25
    map_range.inputs["From Max"].default_value = 0.75
    map_range.inputs["To Min"].default_value = 0.38
    map_range.inputs["To Max"].default_value = 0.68

    nt.links.new(tex_coord.outputs["UV"], noise.inputs["Vector"])
    nt.links.new(noise.outputs["Fac"], map_range.inputs["Value"])
    nt.links.new(map_range.outputs["Result"], bsdf.inputs["Roughness"])
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    # Mandatory node group so Blender glTF exporter packs AO into ORM R channel.
    gltf_group = nt.nodes.new("ShaderNodeGroup")
    gltf_group.name = "glTF_AO_Settings"
    gltf_group.node_tree = ensure_gltf_occlusion_group()
    gltf_group.location = (220, -340)

    return mat, gltf_group


def bake_contact_ao(
    obj: bpy.types.Object,
    gltf_group: bpy.types.ShaderNodeGroup,
    output_dir: str,
    samples: int = 64,
    resolution: int = 1024,
) -> None:
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    scene.cycles.denoising_input_passes = "RGB_ALBEDO_NORMAL"
    scene.render.bake.margin = 8
    scene.render.bake.margin_type = "EXTEND"

    img = bpy.data.images.new(name=f"{obj.name}_ao", width=resolution, height=resolution, alpha=False)
    img.colorspace_settings.name = "Non-Color"
    ao_path = os.path.join(output_dir, f"{obj.name}_ao.png")
    img.filepath_raw = ao_path
    img.file_format = "PNG"

    nt = obj.data.materials[0].node_tree
    tex_node = nt.nodes.new("ShaderNodeTexImage")
    tex_node.image = img
    tex_node.location = (-120, -340)

    uv_node = nt.nodes.new("ShaderNodeUVMap")
    uv_node.uv_map = "LightmapUV"
    uv_node.location = (-360, -340)
    nt.links.new(uv_node.outputs["UV"], tex_node.inputs["Vector"])

    for node in nt.nodes:
        node.select = False
    tex_node.select = True
    nt.nodes.active = tex_node

    obj.data.uv_layers.active = obj.data.uv_layers["LightmapUV"]
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.bake(type="AO")
    img.save()

    nt.links.new(tex_node.outputs["Color"], gltf_group.inputs["Occlusion"])
    obj.data.uv_layers.active = obj.data.uv_layers["UVMap"]


def build_box_collider(
    name: str,
    size_xyz: tuple[float, float, float],
    center_xyz: tuple[float, float, float],
    parent: bpy.types.Object,
) -> bpy.types.Object:
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=center_xyz)
    col = bpy.context.active_object
    col.name = name
    col.scale = size_xyz
    ensure_single_user_and_apply(col)
    col.parent = parent
    col.matrix_parent_inverse = parent.matrix_world.inverted()
    col.display_type = "WIRE"
    col.hide_render = True
    return col


def build_crate_asset(output_path: str, bake_ao: bool, samples: int) -> None:
    clear_scene()
    root = bpy.data.objects.new("crate_oak_hero", None)
    bpy.context.scene.collection.objects.link(root)

    # Custom physics extras preserved by export_extras=True
    root["bodyType"] = "dynamic"
    root["materialClass"] = "hardwood_oak"
    root["density"] = 720.0
    root["friction"] = 0.50
    root["restitution"] = 0.12
    root["ccd"] = False
    root["collisionGroup"] = "DYNAMIC_PROP"

    # Real-world 0.80m x 0.60m x 0.55m cargo crate
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.0, 0.0, 0.275))
    mesh_obj = bpy.context.active_object
    mesh_obj.name = "crate_oak_visual"
    mesh_obj.scale = (0.80, 0.60, 0.55)
    cleanup_topology(mesh_obj)
    ensure_single_user_and_apply(mesh_obj)
    add_hard_surface_modifiers(mesh_obj, bevel_width=0.008)
    set_origin_to_bottom_center(mesh_obj)
    setup_dual_uvs(mesh_obj)

    mat, gltf_group = build_oak_pbr_material()
    mesh_obj.data.materials.append(mat)
    mesh_obj.parent = root
    mesh_obj.matrix_parent_inverse = root.matrix_world.inverted()

    output_dir = os.path.dirname(os.path.abspath(output_path))
    os.makedirs(output_dir, exist_ok=True)
    if bake_ao:
        bake_contact_ao(mesh_obj, gltf_group, output_dir, samples=samples)

    # Simplified box collider matching visual bounds (never raw high-poly mesh)
    col = build_box_collider("COL_BOX_crate_oak_hero", (0.80, 0.60, 0.55), (0.0, 0.0, 0.275), root)

    # Socket anchor for handle / carry point
    socket = bpy.data.objects.new("SOCKET_crate_handle_top", None)
    bpy.context.scene.collection.objects.link(socket)
    socket.location = (0.0, 0.0, 0.55)
    socket.parent = root
    socket.matrix_parent_inverse = root.matrix_world.inverted()

    export_objects: Iterable[bpy.types.Object] = (root, mesh_obj, col, socket)
    bpy.ops.object.select_all(action="DESELECT")
    for obj in export_objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = root

    bpy.ops.export_scene.gltf(
        filepath=output_path,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_tangents=True,
        export_materials="EXPORT",
        export_extras=True,
        export_cameras=False,
        export_lights=False,
        export_draco_mesh_compression_enable=False,
    )
    print(f"Exported uncompressed GLB -> {output_path}")


if __name__ == "__main__":
    parsed = parse_args()
    build_crate_asset(parsed.out, bake_ao=parsed.bake_ao, samples=parsed.samples)
