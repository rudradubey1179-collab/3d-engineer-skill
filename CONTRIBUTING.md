# Contributing

Contributions that improve technical accuracy across Blender 4.x/5.x, Three.js
(r165+ WebGL2/WebGPU), Rapier3D, or the static auditor are welcome.

## Local Verification

Requires Node.js 20+ (zero npm dependencies). Python 3 is optional locally for
checking `examples/blender/*.py` syntax and is enforced in CI.

```bash
node scripts/validate-skill.mjs
node --test tests/test_audit_3d.mjs
node scripts/audit-3d-project.mjs examples/runtime examples/blender --format markdown --fail-on low
```

## Guidelines

1. **Keep `SKILL.md` lean:** Place deep technical guides, API tables, and code
   walkthroughs inside `references/` rather than inflating `SKILL.md` past the
   320-line progressive-disclosure budget.
2. **Verify API accuracy:** Confirm Blender `bpy`, Three.js, and Rapier3D API
   names against current releases before adding a rule or snippet.
3. **Every new scanner rule needs:**
   - A unique ID (`THREE-*`, `RAPIER-*`, `BLENDER-*`, or `ASSET-*`).
   - Accurate severity (`critical` | `high` | `medium` | `low` | `info`),
     category, title, and actionable remediation.
   - Low false-positive patterns validated against both positive and negative
     test cases in `tests/test_audit_3d.mjs`.
4. **Dogfood cleanly:** Reference examples under `examples/runtime/` and
   `examples/blender/` must pass `audit-3d-project.mjs --fail-on low`.
   Intentionally flawed fixtures belong strictly in `examples/bad/`.
