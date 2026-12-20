## Summary
- Describe the change (skill refinement, reference update, example fix, or new auditor rule).

## Checklist
- [ ] `SKILL.md` remains concise (`<= 320` lines) with deep details in `references/`
- [ ] `node scripts/validate-skill.mjs` passes
- [ ] `node --test tests/test_audit_3d.mjs` passes
- [ ] `python3 -m py_compile examples/blender/build_asset_template.py` passes (if Python edited)
- [ ] Reference examples pass `node scripts/audit-3d-project.mjs examples/runtime examples/blender --fail-on low`
