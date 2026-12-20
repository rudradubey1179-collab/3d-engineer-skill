# `ASSET_MANIFEST.md` Template (No-Blender Fallback Contract)

When Blender is unavailable in the execution environment, copy this template
into the project root as `ASSET_MANIFEST.md` alongside reproducible
`scripts/blender/*.py` scripts so any developer or CI runner with Blender 4.x+
can build bit-accurate `.glb` assets with zero guesswork.

---

```markdown
# Asset Manifest

> Generated alongside `scripts/blender/*.py`. Run the build commands below on a
> workstation or CI image with Blender 4.1+ and `@gltf-transform/cli`.

## Global Standards
- Units: `1.0 unit = 1.0 meter` (`+Y Up` on export, `export_yup=True`)
- Texel Density: Hero `1024 px/m` | Secondary `512 px/m` | Background `256 px/m`
- Color Spaces: `baseColor`/`emissive` = sRGB (ETC1S KTX2) | `normal`/`ORM` = Linear (UASTC KTX2)
- Decoders: `/public/assets/decoders/draco/` and `/public/assets/decoders/basis/`

## Assets

| Asset ID | Output Path | Build Script | Real Dimensions (W×D×H m) | LOD0 / LOD1 / LOD2 Tris | Max Tex | Dual UV | Colliders / Sensors / Pivots | Material Extras | Target Size |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: | :--- | :--- | :---: |
| `hero_workbench` | `/public/assets/models/hero_workbench.glb` | `scripts/blender/build_workbench.py` | `1.80 × 0.80 × 0.90` | `18k / 8k / 2.5k` | `2048` | `UV0` + `UV1` | `COL_BOX_workbench_top`, `COL_BOX_workbench_legs_01..04`, `PIVOT_drawer_01`, `SENSOR_BOX_zone` | `oak_wood`, `density=720`, `friction=0.52`, `dynamic=false` | `<= 3.5 MB` |

## Environment HDRI & Audio

| Asset ID | Output Path | Spec / Resolution | License / Source |
| :--- | :--- | :--- | :--- |
| `studio_hdri` | `/public/assets/hdri/studio_2k.hdr` | 2048×1024 linear `.hdr` equirectangular | Specify CC0 source (e.g., Poly Haven) or procedural bake |
| `impact_wood` | `/public/assets/audio/impact_wood.ogg` | 48kHz mono `.ogg`, peak `-1 dBFS`, 3 velocity layers | Specify recorded/CC0 source |

## Build & Optimize Commands

```bash
blender --background --python scripts/blender/build_workbench.py -- --out /tmp/raw_workbench.glb
npx @gltf-transform/cli optimize /tmp/raw_workbench.glb /tmp/geom_workbench.glb --compress draco --texture-compress false
npx @gltf-transform/cli uastc /tmp/geom_workbench.glb /tmp/lin_workbench.glb --slots "{normalTexture,occlusionTexture,metallicRoughnessTexture}" --level 3 --zstd 18
npx @gltf-transform/cli resize /tmp/lin_workbench.glb /tmp/res_workbench.glb --width 2048 --height 2048
npx @gltf-transform/cli etc1s /tmp/res_workbench.glb public/assets/models/hero_workbench.glb --slots "{baseColorTexture,emissiveTexture}" --quality 192
```

## Verification Checklist
- [ ] Zero raw un-exported nodes or cameras/lights embedded in `.glb`
- [ ] All transforms applied (`scale == [1, 1, 1]`)
- [ ] `UV1` non-overlapping for AO / lightmap
- [ ] `glTF Settings` → `Occlusion` socket exports ORM `R` channel
- [ ] `COL_*` hidden & stripped at runtime; zero dynamic trimeshes
- [ ] File sizes pass `node scripts/audit-3d-project.mjs .`
```
