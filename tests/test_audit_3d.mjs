import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { RULES, computeScore, scanPath, toSarif } from '../scripts/audit-3d-project.mjs';
import { validateSkill } from '../scripts/validate-skill.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('validateSkill passes with zero errors', () => {
  const errors = validateSkill(REPO_ROOT);
  assert.deepEqual(errors, []);
});

test('clean runtime and blender examples pass audit with zero findings', () => {
  const result = scanPath(
    [path.join(REPO_ROOT, 'examples', 'runtime'), path.join(REPO_ROOT, 'examples', 'blender')],
    { rootDir: REPO_ROOT },
  );
  assert.equal(result.findings.length, 0, JSON.stringify(result.findings, null, 2));
  assert.equal(result.score, 100);
});

test('bad_scene.tsx triggers realism, perf, rendering, and color-space rules', () => {
  const result = scanPath(path.join(REPO_ROOT, 'examples', 'bad', 'bad_scene.tsx'), { rootDir: REPO_ROOT });
  const ids = new Set(result.findings.map((f) => f.ruleId));
  for (const expected of [
    'THREE-PRIM-001',
    'THREE-MAT-001',
    'THREE-ALLOC-001',
    'THREE-STATE-001',
    'THREE-SHADOW-001',
    'THREE-TONE-001',
    'THREE-CS-001',
  ]) {
    assert.ok(ids.has(expected), `Expected ${expected} in ${[...ids].join(', ')}`);
  }
  assert.ok(result.score < 50);
});

test('bad_physics.ts triggers Rapier, DPR, UV2, and GPU cleanup rules', () => {
  const result = scanPath(path.join(REPO_ROOT, 'examples', 'bad', 'bad_physics.ts'), { rootDir: REPO_ROOT });
  const ids = new Set(result.findings.map((f) => f.ruleId));
  for (const expected of [
    'THREE-DPR-001',
    'THREE-UV-001',
    'THREE-CLEANUP-001',
    'RAPIER-DT-001',
    'RAPIER-TRIMESH-001',
    'RAPIER-FREE-001',
  ]) {
    assert.ok(ids.has(expected), `Expected ${expected} in ${[...ids].join(', ')}`);
  }
});

test('bad_blender_export.py triggers Blender 4.x API, BSDF, glTF, and transform rules', () => {
  const result = scanPath(path.join(REPO_ROOT, 'examples', 'bad', 'bad_blender_export.py'), { rootDir: REPO_ROOT });
  const ids = new Set(result.findings.map((f) => f.ruleId));
  for (const expected of [
    'BLENDER-API-001',
    'BLENDER-BSDF-001',
    'BLENDER-GLTF-001',
    'BLENDER-SCALE-001',
  ]) {
    assert.ok(ids.has(expected), `Expected ${expected} in ${[...ids].join(', ')}`);
  }
});

test('inline suppression requires reason=<text>', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-3d-sup-'));
  try {
    const validFile = path.join(tmpDir, 'valid.ts');
    const invalidFile = path.join(tmpDir, 'invalid.ts');
    fs.writeFileSync(
      validFile,
      '// 3d-audit-ignore: THREE-PRIM-001 reason=math-plot\nconst g = new THREE.BoxGeometry(1, 1, 1);\n',
    );
    fs.writeFileSync(
      invalidFile,
      '// 3d-audit-ignore: THREE-PRIM-001\nconst g = new THREE.BoxGeometry(1, 1, 1);\n',
    );
    assert.equal(scanPath(validFile, { rootDir: tmpDir }).findings.length, 0);
    assert.equal(scanPath(invalidFile, { rootDir: tmpDir }).findings.length, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('GLB budget check flags oversized assets', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-3d-glb-'));
  try {
    const bigGlb = path.join(tmpDir, 'huge.glb');
    fs.writeFileSync(bigGlb, Buffer.alloc(1024 * 1024 + 16));
    const result = scanPath(bigGlb, { rootDir: tmpDir, maxGlbMb: 1, maxTotalMb: 2 });
    assert.equal(result.glbCount, 1);
    assert.ok(result.findings.some((f) => f.ruleId === 'ASSET-OPT-001'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('SARIF 2.1.0 output contains schema, rules, and mapped results', () => {
  const scan = scanPath(path.join(REPO_ROOT, 'examples', 'bad'), { rootDir: REPO_ROOT });
  const sarif = toSarif(scan);
  assert.equal(sarif.version, '2.1.0');
  assert.equal(sarif.runs.length, 1);
  assert.equal(sarif.runs[0].tool.driver.rules.length, RULES.length);
  assert.equal(sarif.runs[0].results.length, scan.findings.length);
  assert.ok(sarif.runs[0].results.every((r) => r.locations[0].physicalLocation.region.startLine >= 1));
});

test('computeScore clamps at 0', () => {
  assert.equal(computeScore([{ severity: 'critical' }, { severity: 'critical' }, { severity: 'critical' }, { severity: 'critical' }, { severity: 'critical' }, { severity: 'critical' }]), 0);
  assert.equal(computeScore([{ severity: 'info' }]), 100);
});

test('RAPIER-INIT-001 triggers without abort/mounted guard and passes with AbortSignal', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-3d-init-'));
  try {
    const bad = path.join(tmpDir, 'no_guard.ts');
    const good = path.join(tmpDir, 'guarded.ts');
    fs.writeFileSync(bad, 'import RAPIER from "@dimforge/rapier3d-compat";\nexport async function go() { await RAPIER.init(); }\n');
    fs.writeFileSync(good, 'import RAPIER from "@dimforge/rapier3d-compat";\nexport async function go(signal: AbortSignal) { await RAPIER.init(); if (signal.aborted) return; }\n');
    assert.ok(scanPath(bad, { rootDir: tmpDir }).findings.some((f) => f.ruleId === 'RAPIER-INIT-001'));
    assert.equal(scanPath(good, { rootDir: tmpDir }).findings.length, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
