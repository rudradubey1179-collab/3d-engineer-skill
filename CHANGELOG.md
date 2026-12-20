# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2026-12-20

### Added
- Progressive-disclosure `SKILL.md` defining the 5-phase photorealistic 3D,
  Blender 4.x+, Three.js r165+, and Rapier3D engineering protocol.
- Seven deep reference guides in `references/`:
  - `blender-pipeline.md` (Blender 4.x+ breaking APIs, bevels, dual UVs,
    MikkTSpace triangulation, Principled BSDF mapping, `glTF Settings` ORM AO,
    Cycles baking, `COL_*`/`SENSOR_*`/`PIVOT_*` colliders, Draco/UASTC KTX2).
  - `rendering-and-pbr.md` (AgX/ACESFilmic, zero double tone-mapping, HDRI
    IBL, texel-snapped shadows, linear vs. sRGB color spaces, `uv1` channels,
    `MeshPhysicalMaterial` recipes, `EffectComposer`, WebGPU/TSL path).
  - `physics-rapier-architecture.md` (fixed-timestep accumulator + substep
    cap, zero-alloc double-buffered interpolation, CCD, `PhysicsAssetBinder`,
    32-bit `interactionGroups`, joints, `EventQueue` contact forces, teardown).
  - `camera-audio-and-ui.md` (Orbit/3P/1P rigs, `KinematicCharacterController`,
    spatial Web Audio impulse mapping, zero-rerender HUD).
  - `performance-and-budgets.md` (draw-call/triangle/VRAM/bundle ceilings,
    singleton decoders, `InstancedMesh`/`BatchedMesh`, LODs, disposal).
  - `audit-output-and-scoring.md` (severity rubric, 0–100 score, templates,
    inline suppression policy, SARIF 2.1.0 CI integration).
  - `asset-manifest-template.md` (reproducible spec template when Blender is
    unavailable locally).
- Zero-dependency static auditor `scripts/audit-3d-project.mjs` with `text`,
  `markdown`, `json`, and `sarif` (2.1.0) output plus `.glb` size budget checks.
- Structural & dogfood validator `scripts/validate-skill.mjs`.
- Reference implementations in `examples/blender/` and `examples/runtime/`,
  plus intentionally flawed synthetic test fixtures in `examples/bad/`.
- Automated `node:test` suite (`tests/test_audit_3d.mjs`) and SHA-pinned
  least-privilege GitHub Actions workflow (`.github/workflows/ci.yml`).
