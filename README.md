# ultra-realistic-3d-engineer

**A photorealistic 3D graphics, Blender 4.x+ asset pipeline, deterministic
Rapier3D physics, and locked 60 FPS engineering skill** — built for
[Agent Skills](https://agentskills.io)-compatible coding agents (Google
Antigravity, Claude Code, Codex CLI, Cursor, and more).

Ships with a lean progressive-disclosure `SKILL.md`, **seven deep reference
guides**, production **Blender 4.1+** and **Three.js + Rapier3D** reference
modules, and a **zero-dependency static 3D auditor** with **SARIF 2.1.0**
output for GitHub Code Scanning.

---

## Why This Skill Exists

Default AI-generated 3D web apps almost always look and feel broken: raw
`BoxGeometry` programmer art, flat untextured colors, double tone-mapping,
crashed Blender 3.x `bpy` APIs (`use_auto_smooth`), wrong linear vs. sRGB PBR
color spaces, infinite `<ContactShadows>` GPU killers, dynamic concave trimesh
explosions, per-frame `new THREE.Vector3()` GC spikes, and `setState` inside
`useFrame`.

`ultra-realistic-3d-engineer` enforces a strict **5-phase production protocol**:

1. **Environment & Asset Audit** — detect Blender CLI / MCP, `@gltf-transform/cli`,
   and existing `/public/assets/`, then run static triage.
2. **Asset Pipeline First** — author, bevel, unwrap (`UV0` + `UV1`), bake
   Cycles AO/normal/lightmaps, pack ORM via `glTF Settings → Occlusion`, author
   `COL_*`/`SENSOR_*`/`PIVOT_*` proxies, and optimize with Draco + UASTC/ETC1S
   KTX2 (or emit reproducible `scripts/blender/*.py` + `ASSET_MANIFEST.md`).
3. **Modular Runtime Build** — cleanly separate renderer/IBL/post-FX, singleton
   loaders + `PhysicsAssetBinder`, fixed-timestep Rapier3D world, camera/audio,
   and zero-rerender ref-driven UI.
4. **Static Audit & Budget Gate** — run `audit-3d-project.mjs` and hold
   `< 120` draw calls, `< 1.2M` desktop tris, `< 25 MB` initial `.glb` bundle,
   and zero per-frame allocations.
5. **Pre-Output Verification** — audit every checklist box honestly; never
   claim ungenerated binary assets exist on disk.

---

## End-to-End Pipeline

```mermaid
flowchart LR
    A["Blender 4.x+ bpy / MCP"] --> B["Bevels + Dual UV + Cycles Bake"]
    B --> C["ORM + COL_* + glTF Export"]
    C --> D["gltf-transform: Draco + UASTC/ETC1S KTX2"]
    D --> E["Three.js r165+ AgX + HDRI IBL + N8AO"]
    D --> F["PhysicsAssetBinder -> Rapier3D WASM"]
    E --> G["60 FPS Loop + Zero-Alloc Interpolation"]
    F --> G
```

---

## Repository Layout (Progressive Disclosure)

```text
ultra-realistic-3d-engineer/
├── SKILL.md                                  # Lean entrypoint (191 lines) loaded on demand
├── references/
│   ├── blender-pipeline.md                   # Blender 4.x+ breaking APIs, bevels, dual UVs, ORM AO, Cycles, COL_*, KTX2
│   ├── rendering-and-pbr.md                  # AgX, single tone-map, HDRI IBL, shadow snapping, sRGB/linear, WebGPU/TSL
│   ├── physics-rapier-architecture.md        # Fixed-dt, substep cap, interpolation, CCD, 32-bit bitmasks, joints, teardown
│   ├── camera-audio-and-ui.md                # Orbit/3P/1P rigs, KinematicCharacterController, HRTF Web Audio, ref HUD
│   ├── performance-and-budgets.md            # Desktop/mobile ceilings, InstancedMesh/BatchedMesh, LODs, disposal
│   ├── audit-output-and-scoring.md           # Severity rubric, 0-100 score, templates, suppressions, SARIF CI
│   └── asset-manifest-template.md            # Reproducible manifest when Blender is absent locally
├── scripts/
│   ├── audit-3d-project.mjs                  # Zero-dependency 22-rule auditor (text, markdown, json, sarif 2.1.0)
│   └── validate-skill.mjs                    # Validates frontmatter, links, line budget, rules, and dogfood scan
├── examples/
│   ├── blender/build_asset_template.py       # Blender 4.1+ headless authoring, AO bake, ORM & COL_* template
│   ├── runtime/
│   │   ├── physics-world.ts                  # StrictMode-safe Rapier3D fixed-dt controller + EventQueue debounce
│   │   ├── physics-asset-binder.ts           # GLB COL_*/SENSOR_*/PIVOT_* binder with convex null-guard & cleanup
│   │   └── scene-renderer.ts                 # AgX renderer, PMREM HDRI, texel-snapped shadows, Draco/KTX2 singleton
│   └── bad/                                  # Intentionally flawed synthetic fixtures (test suite only)
├── tests/test_audit_3d.mjs                   # node:test verification suite
└── .github/workflows/ci.yml                  # Least-privilege SHA-pinned CI workflow (Node 20/22 + py_compile)
```

---

## Installation

### Google Antigravity

Global (all workspaces):

```bash
git clone https://github.com/rudradubey1179-collab/3d-engineer-skill.git ~/.gemini/config/skills/ultra-realistic-3d-engineer
```

Project-local (shared via repository):

```bash
git clone https://github.com/rudradubey1179-collab/3d-engineer-skill.git .agents/skills/ultra-realistic-3d-engineer
```

### Claude Code / Codex CLI / Cursor

Copy or symlink this repository directory into your tool's skills folder
(e.g., `~/.claude/skills/ultra-realistic-3d-engineer` or
`.cursor/skills/ultra-realistic-3d-engineer`).

---

## CLI Static Auditor

Requires **Node.js 20+** (zero npm dependencies).

```bash
# Human-readable terminal output
node scripts/audit-3d-project.mjs /path/to/your-3d-app

# Markdown PR summary, failing on medium+ findings
node scripts/audit-3d-project.mjs /path/to/your-3d-app --format markdown --fail-on medium

# SARIF 2.1.0 for GitHub Code Scanning
node scripts/audit-3d-project.mjs /path/to/your-3d-app --format sarif --fail-on high > audit-3d.sarif

# Custom GLB asset budgets (MB)
node scripts/audit-3d-project.mjs /path/to/your-3d-app --max-glb-mb 8 --max-total-mb 20
```

Suppress verified exceptions inline with a mandatory reason:

```ts
// 3d-audit-ignore: THREE-PRIM-001 reason=debug collider wireframe
```

```python
# 3d-audit-ignore: BLENDER-SCALE-001 reason=rig helper excluded from export
```

### Rule Coverage (22 Rules)

- **Realism:** `THREE-PRIM-001`, `THREE-MAT-001`
- **Rendering:** `THREE-TONE-001`, `THREE-CS-001`, `THREE-UV-001`
- **Performance:** `THREE-ALLOC-001`, `THREE-STATE-001`, `THREE-SHADOW-001`,
  `THREE-DPR-001`, `THREE-TRANS-001`
- **Physics (Rapier3D):** `RAPIER-DT-001`, `RAPIER-TRIMESH-001`,
  `RAPIER-FREE-001`, `RAPIER-INIT-001`
- **Blender 4.x+:** `BLENDER-API-001`, `BLENDER-BSDF-001`, `BLENDER-GLTF-001`,
  `BLENDER-SCALE-001`
- **Lifecycle, Audio & Assets:** `THREE-CLEANUP-001`, `THREE-CTX-001`,
  `THREE-AUDIO-001`, `ASSET-OPT-001`

---

## Local Development & Verification

```bash
node scripts/validate-skill.mjs
node --test tests/test_audit_3d.mjs
node scripts/audit-3d-project.mjs examples/runtime examples/blender --format markdown --fail-on low
python3 -m py_compile examples/blender/build_asset_template.py
```

---

## Contributing & License

See [CONTRIBUTING.md](./CONTRIBUTING.md) and [SECURITY.md](./SECURITY.md).
Released under the [MIT License](./LICENSE).
