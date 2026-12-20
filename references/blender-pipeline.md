# Blender 4.x+ Asset Authoring, Baking & glTF Export Pipeline

Realism is determined in Blender before a single line of Three.js executes.
This guide codifies the Blender 4.x/5.x headless `bpy` and MCP workflow so
every exported `.glb` is physically scaled, artifact-free, PBR-packed, and
physics-ready.

---

## 1. Blender 4.x / 5.x Breaking API Traps (Do Not Crash Headless Runs)

Many older tutorials and generated scripts fail immediately on Blender 4.0+:

| Removed / Legacy API (Blender 3.x) | Blender 4.x / 5.x Replacement | Impact |
| :--- | :--- | :--- |
| `mesh.use_auto_smooth = True` / `auto_smooth_angle` | `bpy.ops.object.shade_smooth_by_angle(angle=math.radians(30))` or `WeightedNormal` modifier (`keep_sharp=True`) | Removed in Blender 4.1 (`AttributeError`) |
| `bsdf.inputs['Specular']` | `bsdf.inputs['Specular IOR Level']` | `KeyError` |
| `bsdf.inputs['Clearcoat']` | `bsdf.inputs['Coat Weight']` | `KeyError` |
| `bsdf.inputs['Clearcoat Roughness']` | `bsdf.inputs['Coat Roughness']` | `KeyError` |
| `bsdf.inputs['Transmission']` | `bsdf.inputs['Transmission Weight']` | `KeyError` |
| `bsdf.inputs['Sheen']` | `bsdf.inputs['Sheen Weight']` | `KeyError` |
| `bsdf.inputs['Subsurface']` | `bsdf.inputs['Subsurface Weight']` | `KeyError` |
| `bsdf.inputs['Emission']` | `bsdf.inputs['Emission Color']` + `bsdf.inputs['Emission Strength']` | `KeyError` |
| `mesh.calc_normals_split()` | Removed in 4.1; read `mesh.corner_normals` directly | `AttributeError` |
| `bpy.ops.export_scene.gltf(use_selection=...)` with unapplied multi-user data | Make single-user first (`obj.data = obj.data.copy()`) before `transform_apply` | `RuntimeError: Cannot apply to a multi user mesh` |

> **Version guard helper:** When authoring portable scripts, resolve sockets via
> a helper that checks `if name in bsdf.inputs: return bsdf.inputs[name]` and
> fails explicitly if neither expected socket exists.

---

## 2. Geometry, Metric Scale, Origins & Topology

1. **Metric Scene Settings:**
   - `scene.unit_settings.system = 'METRIC'`
   - `scene.unit_settings.scale_length = 1.0`
   - Real-world reference dimensions: human eye height `1.65m`, doorway
     `2.10m × 0.90m`, chair seat `0.45m`, desk/table `0.75m`, stair riser
     `0.17–0.18m`, stair tread `0.28–0.30m`.
2. **Kill Razor-Sharp 90° Edges:**
   - Real machined, wooden, concrete, and molded edges always carry a radius
     that catches specular highlights.
   - Add **Bevel Modifier**: `segments = 2` (or `3` on hero close-ups),
     `width = 0.002m–0.015m` scaled to object size, `limit_method = 'ANGLE'`,
     `angle_limit = math.radians(30)`, `harden_normals = False`.
   - Follow with **Weighted Normal Modifier**: `keep_sharp = True`,
     `weight = 50`.
   - Enable smooth shading (`shade_smooth_by_angle(angle=math.radians(35))`).
   - Add **Triangulate Modifier** (`quad_method='BEAUTY'`,
     `ngon_method='BEAUTY'`, `keep_custom_normals=True`) **before** tangent-space
     normal baking so Cycles and glTF share identical MikkTSpace tangents.
3. **Clean Transforms & Origins:**
   - Ensure single-user mesh datablocks before applying rotation & scale:
     `bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)`.
   - Every exported node must have `scale == (1, 1, 1)` (non-uniform scale
     skews tangent normals and destabilizes physics inertia tensors).
   - **Origins:**
     - Static ground-resting props/buildings: **bottom-center** (`z = min_z`).
     - Dynamic rigid bodies: **center of mass / geometric bounds center**.
     - Hinged/sliding mechanisms: exact **joint pivot axis**.
4. **Topology Cleanup:**
   - `bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0001)`
   - `bmesh.ops.recalc_face_normals(bm, faces=bm.faces)`
   - Delete interior/unseen faces and verify zero degenerate zero-area tris.

---

## 3. Dual UV Contract (`UV0` + `UV1`)

| UV Layer | glTF Attribute | Three.js r152+ Attribute | Purpose | Packing Rule |
| :--- | :--- | :--- | :--- | :--- |
| `UVMap` (index 0) | `TEXCOORD_0` | `geometry.attributes.uv` | Tileable PBR albedo, normal, roughness, metallic | Consistent texel density (`512–1024 px/m` hero, `256 px/m` secondary) |
| `LightmapUV` (index 1) | `TEXCOORD_1` | `geometry.attributes.uv1` | Baked AO & static indirect diffuse lightmap | Non-overlapping islands, `island_margin >= 0.02`, zero mirrored overlap |

> **Three.js trap:** Three.js r152 renamed `uv2` to `uv1`. Always verify
> `aoMap.channel = 1` and `lightMap.channel = 1` when bound to `LightmapUV`.

---

## 4. Material Authoring & Mandatory ORM Packing

Use **Principled BSDF** strictly mapped to glTF 2.0 core & extensions:

- **Base Color** (`sRGB`), **Metallic** (`Non-Color`), **Roughness**
  (`Non-Color`), **Normal** (`Non-Color`, tangent space), **Emission Color /
  Strength**, **Coat Weight / Roughness** (lacquer, car paint, ceramic),
  **Transmission Weight / IOR** (glass, acrylic, water), **Sheen Weight /
  Roughness** (velvet, fabric).
- **Never ship flat uniform roughness.** Blend subtle procedural noise, edge
  wear, or smudge variation (e.g., `0.18–0.38` instead of flat `0.25`) and
  bake down to image textures before export.

### Packing ORM (Occlusion / Roughness / Metallic)

- **R:** Ambient Occlusion (AO)
- **G:** Roughness
- **B:** Metallic

**Critical Blender glTF AO Export Trap:**
Blender's glTF 2.0 exporter does **not** automatically export an AO image
unless you route it into the **`glTF Settings`** node group's **`Occlusion`**
socket! Create (or look up) a node group named `glTF Settings` with an input
socket named `Occlusion`, attach the baked grayscale AO texture (set to
`Non-Color` and sampled via `UVMap` / `LightmapUV`), and the exporter will
automatically pack `R=AO, G=Roughness, B=Metallic` into the glTF
`occlusionTexture` + `metallicRoughnessTexture` sharing a single RGB file.

---

## 5. Cycles Baking Workflow

Configure Cycles for clean, noise-free bakes:

- `scene.render.engine = 'CYCLES'`
- `scene.cycles.device = 'CPU'` (or `'GPU'` when verified available in CLI)
- `scene.cycles.samples = 64` (props) to `128` (hero/interior lightmaps)
- `scene.cycles.use_denoising = True` (OpenImageDenoise, `input_passes='RGB_ALBEDO_NORMAL'`)
- `scene.render.bake.margin = 8` (pixels; prevents mipmap seam bleeding)
- `scene.render.bake.margin_type = 'EXTEND'`

| Bake Pass | `bake_type` | Target UV | Notes |
| :--- | :--- | :--- | :--- |
| High→Low Normal | `'NORMAL'` | `UV0` | `use_selected_to_active=True`, `normal_space='TANGENT'`, tune `cage_extrusion` (e.g. `0.02m`) + `max_ray_distance` (`0.08m`) |
| Contact AO | `'AO'` | `UV1` | Distance `0.5m–1.5m` in shader/world; wire into `glTF Settings → Occlusion` |
| Static Lightmap | `'DIFFUSE'` | `UV1` | `use_pass_direct=True`, `use_pass_indirect=True`, `use_pass_color=False`; export HDR (`.hdr`/`.exr`) or RGBM/WebP |
| Metallic/Roughness | `'EMIT'` (temp wired) | `UV0` | Bake procedural noise nodes through Emission for linear exactness |

Always set color space of non-color bake target images to `'Non-Color'` **before**
baking, and call `img.save_render()` / `img.save()` explicitly before export.

---

## 6. Physics Collider, Sensor & Anchor Naming Contract

Author lightweight, invisible physics proxies directly inside Blender in a
dedicated `Colliders` collection (never leave them visible at runtime):

| Prefix | Runtime Physics Shape | Allowed Body Types | Rules |
| :--- | :--- | :--- | :--- |
| `COL_BOX_<bodyName>[_NN]` | Oriented Cuboid | Fixed, Dynamic, Kinematic | Derived from tight local bounding box; zero skew |
| `COL_SPHERE_<bodyName>[_NN]` | Sphere | Fixed, Dynamic, Kinematic | Radius = `max(hx, hy, hz)` or exact sphere radius |
| `COL_CAPSULE_<bodyName>[_NN]` | Vertical Capsule | Fixed, Dynamic, Kinematic | Total height `>= 2 * radius`; ideal for pillars & characters |
| `COL_CONVEX_<bodyName>[_NN]` | Convex Hull | Fixed, Dynamic, Kinematic | **Mandatory** for irregular dynamic props; keep `<= 64` verts, watertight, outward normals |
| `COL_TRIMESH_<bodyName>[_NN]` | Static Triangle Mesh | **Fixed ONLY** | Terrain, rooms, walls, stairs, ramps; **never dynamic** |
| `SENSOR_BOX_<name>` / `SENSOR_SPHERE_<name>` | Trigger Volume (`sensor=true`) | Fixed, Kinematic | Triggers zones, checkpoints, audio beds, no impulse response |
| `PIVOT_<name>` | Empty (no collider) | Any | Exact hinge/slider/ball-socket axis (local `+Y` or documented axis) |
| `SOCKET_<name>` | Empty (no collider) | Any | Camera anchor, prop attach point, light/particle mount |

> **Compound colliders:** Suffix multiple primitives (`COL_BOX_table_01`,
> `COL_BOX_table_02`, ...) parented to the same logical root so the runtime
> attaches them as one multi-shape rigid body with accurate inertia.

### Custom Physics Extras (`export_extras=True`)

Attach custom properties on the logical root object (or collider mesh):

```python
obj["bodyType"] = "dynamic"       # "fixed" | "dynamic" | "kinematicPosition" | "kinematicVelocity"
obj["materialClass"] = "oak_wood" # Drives density/friction/restitution lookup & audio foley
obj["density"] = 650.0            # kg/m^3 (preferred over arbitrary mass)
obj["friction"] = 0.55
obj["restitution"] = 0.18
obj["ccd"] = False                # True for fast/thin dynamic objects
obj["collisionGroup"] = "DYNAMIC_PROP"
```

---

## 7. Headless Export & `@gltf-transform/cli` Optimization

Always export **uncompressed** `.glb` from Blender first, then optimize with
`@gltf-transform/cli` so compression settings are deterministic and never
double-compressed:

```python
bpy.ops.export_scene.gltf(
    filepath=output_path,
    export_format='GLB',
    use_selection=True,
    export_yup=True,
    export_apply=True,
    export_texcoords=True,
    export_normals=True,
    export_tangents=True,
    export_materials='EXPORT',
    export_extras=True,
    export_cameras=False,
    export_lights=False,
    export_draco_mesh_compression_enable=False,
)
```

Compress geometry and textures in **separate passes** so normal & ORM maps
never suffer ETC1S block artifacts:

```bash
# 1. Deduplicate, prune unused nodes, weld & quantize + Draco geometry compression
npx @gltf-transform/cli optimize raw.glb geom.glb \
  --compress draco \
  --texture-compress false

# 2. UASTC KTX2 for linear data maps (normals, metallic-roughness, occlusion)
npx @gltf-transform/cli uastc geom.glb linear.glb \
  --slots "{normalTexture,occlusionTexture,metallicRoughnessTexture}" \
  --level 3 \
  --zstd 18

# 3. ETC1S KTX2 for color maps (baseColor, emissive) capped to 2048px (1024px secondary props)
npx @gltf-transform/cli resize linear.glb resized.glb --width 2048 --height 2048
npx @gltf-transform/cli etc1s resized.glb final.glb \
  --slots "{baseColorTexture,emissiveTexture}" \
  --quality 192
```

*(Note: verify flag names against your installed `@gltf-transform/cli` major
version via `npx @gltf-transform/cli --help` before wiring into CI.)*

---

## 8. Environment Detection & Fallback Protocol

1. Check `blender --version` (CLI) and whether a Blender MCP server is active.
2. If **available:** run `blender --background --python scripts/blender/<build>.py -- --out public/assets/models/<name>.glb` (add `--disable-autoexec` whenever opening any third-party `.blend` file).
3. If **unavailable:** do **not** fake `.glb` binaries or substitute raw Three.js primitives. Emit complete reproducible `scripts/blender/*.py` scripts, exact CLI build/optimize commands, and an `ASSET_MANIFEST.md` built from [asset-manifest-template.md](./asset-manifest-template.md).
