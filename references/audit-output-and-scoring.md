# 3D Audit Output, Scoring Rubric & CI Integration

Use this format when running **Audit / Review** mode or reporting the Phase 4
static audit gate during **Build / Upgrade** mode.

---

## 1. Severity Rubric

| Severity | Definition | Example Findings | Gate Policy |
| :--- | :--- | :--- | :--- |
| `critical` | Crashes runtime/Blender, breaks physics stability, or causes severe memory/GPU failure | Dynamic concave `Trimesh`, removed Blender 4.1 `use_auto_smooth`, React `setState` in `useFrame` | Always block merge |
| `high` | Major visual/physics/perf defect visible to users | Double tone-mapping, wrong linear vs. sRGB color space, infinite `ContactShadows`, unclamped `world.step(delta)`, missing `.free()`/`.dispose()`, unguarded raw primitives | Block merge |
| `medium` | Noticeable quality/FPS degradation or Blender pipeline flaw | Per-frame `new THREE.*` alloc, legacy `uv2`, uncapped DPR, missing `export_yup`/`export_apply`/`export_extras`, legacy BSDF socket names, `.glb > 10 MB` | Fix before release |
| `low` | Hardening gap or maintainability risk | Missing `webglcontextlost` listener, raw magic-number collision masks | Track or fix |
| `info` | Best-practice or verification hint | Eager `AudioContext`, high-res `transmission` pass check, asset bundle approaching ceiling | Review contextually |

---

## 2. Realism, Physics & Performance Score (0–100)

Start at `100` and subtract per distinct root finding (capped at `0`):

- `critical`: `-20`
- `high`: `-10`
- `medium`: `-5`
- `low`: `-2`
- `info`: `0`

| Band | Meaning |
| :--- | :--- |
| `90–100` | Production-ready (minor hints only) |
| `75–89` | Solid baseline; clear medium/low polish items remain |
| `50–74` | Significant visual, physics, or FPS defects |
| `< 50` | Programmer-art / unstable prototype; rebuild against protocol |

---

## 3. Audit Report Template

```markdown
## 3D Engineering Audit — <Project Name>
- **Score:** <N>/100 | **Findings:** <C> critical, <H> high, <M> medium, <L> low, <I> info
- **Tooling Detected:** Blender <ver|missing> | @gltf-transform <ver|missing> | Node <ver>
- **Assets Checked:** <count> `.glb` (<total> MB)

### Ranked Findings
1. `[HIGH]` **THREE-TONE-001** `src/scene/Stage.tsx:42` — Double tone-mapping detected
   - **Impact:** Washed/crushed highlights and skewed HDR bloom threshold.
   - **Fix:** Set `gl={{ toneMapping: THREE.NoToneMapping }}` when `<ToneMapping mode={ToneMappingMode.AGX} />` runs inside `EffectComposer`.

### Unverified / Missing Runtime Checks
- List anything requiring live GPU profiling or Blender execution unavailable in this environment.
```

---

## 4. Inline Suppression Policy

Suppress only verified intentional exceptions (e.g., invisible debug wireframe,
scientific plot, sky dome) with a written reason:

- **JS/TS/TSX:** `// 3d-audit-ignore: THREE-PRIM-001 reason=debug collider wireframe`
- **Python (`bpy`):** `# 3d-audit-ignore: BLENDER-SCALE-001 reason=helper rig excluded from glTF export`

Bare suppressions without `reason=...` are invalid and ignored by policy reviews.

---

## 5. GitHub Code Scanning (SARIF 2.1.0)

Run the zero-dependency auditor in CI:

```bash
node scripts/audit-3d-project.mjs . --format sarif --fail-on high > audit-3d.sarif
```

Supported flags:

- `--format text | markdown | json | sarif` (default: `text`)
- `--fail-on critical | high | medium | low | none` (default: `high`)
- `--exclude <comma-separated relative prefixes>`
- `--max-glb-mb <n>` (default: `10`)
- `--max-total-mb <n>` (default: `25`)
