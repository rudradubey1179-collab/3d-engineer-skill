"""Synthetic intentionally flawed Blender script for scanner testing only."""

import bpy


def bad_export(obj, bsdf, out_path):
    obj.data.use_auto_smooth = True
    bsdf.inputs["Clearcoat"].default_value = 1.0
    bsdf.inputs["Transmission"].default_value = 0.8
    bpy.ops.export_scene.gltf(filepath=out_path, export_format="GLB")
