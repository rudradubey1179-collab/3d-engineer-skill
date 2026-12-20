# Security Policy

## Reporting a Vulnerability

If you discover a security issue in `ultra-realistic-3d-engineer`—such as
command injection, path traversal, or ReDoS in `scripts/audit-3d-project.mjs`,
unsafe defaults in `examples/blender/` or `examples/runtime/`, or GitHub
Actions workflow issues—please report it responsibly:

1. **Do not** open a public issue with exploit details.
2. Use GitHub's **Private Vulnerability Reporting** feature on this repository
   (Security tab → Advisories → Report a vulnerability).
3. Include a minimal reproduction, affected file/rule ID, and impact summary.

## Scope

This repository contains documentation, Blender/TypeScript reference templates,
and a zero-dependency static auditor. It does not execute untrusted external
`.blend` or `.glb` binaries during scanning. Note: running headless Blender
scripts from untrusted sources can execute arbitrary Python—always inspect
third-party `bpy` scripts and pass `--disable-autoexec` when opening external
`.blend` files.
