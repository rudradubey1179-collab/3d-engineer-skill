#!/usr/bin/env node
/**
 * Zero-dependency static auditor for Three.js / R3F / Rapier3D / Blender bpy
 * 3D projects. Supports text, markdown, json, and SARIF 2.1.0 output formats.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SEVERITY_ORDER = { info: 0, low: 1, medium: 2, high: 3, critical: 4 };
const SEVERITY_PENALTY = { critical: 20, high: 10, medium: 5, low: 2, info: 0 };
const SARIF_LEVEL = { critical: 'error', high: 'error', medium: 'warning', low: 'note', info: 'note' };

const CODE_EXTS = new Set(['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs']);
const PY_EXTS = new Set(['.py']);
const IGNORED_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', '__pycache__']);
const IGNORE_DIRECTIVE_RE = /(?:\/\/|#)\s*3d-audit-ignore:\s*([A-Z0-9-]+)\s+reason=\S+/;

export const RULES = [
  {
    id: 'THREE-PRIM-001',
    category: 'realism',
    severity: 'high',
    title: 'Raw primitive geometry used for potential real-world visual',
    remediation: 'Author meshes in Blender (bevels, weighted normals, dual UVs) and load .glb via GLTFLoader. Suppress only for debug wireframes, sky/ground proxies, or requested math plots.',
  },
  {
    id: 'THREE-MAT-001',
    category: 'realism',
    severity: 'medium',
    title: 'Non-PBR material detected (Basic/Lambert/Phong)',
    remediation: 'Use MeshStandardMaterial or MeshPhysicalMaterial driven by PBR textures and HDRI IBL. Reserve MeshBasicMaterial strictly for sky domes or emissive indicators.',
  },
  {
    id: 'THREE-ALLOC-001',
    category: 'performance',
    severity: 'medium',
    title: 'Per-frame Three.js heap allocation inside animation loop',
    remediation: 'Hoist scratch Vector/Quaternion/Matrix/Euler/Box3/Color/Raycaster instances to module scope and mutate them in place.',
  },
  {
    id: 'THREE-STATE-001',
    category: 'performance',
    severity: 'critical',
    title: 'React state setter invoked inside useFrame loop',
    remediation: 'Never call setState inside useFrame/rAF. Mutate DOM refs directly or read transient Zustand store state.',
  },
  {
    id: 'THREE-SHADOW-001',
    category: 'performance',
    severity: 'high',
    title: 'ContactShadows without static frames cap re-renders every frame',
    remediation: 'Set frames={1} on <ContactShadows /> for static grounding (or trigger manual bakes only when props move).',
  },
  {
    id: 'THREE-TONE-001',
    category: 'rendering',
    severity: 'high',
    title: 'Potential double tone-mapping (renderer + EffectComposer ToneMapping)',
    remediation: 'Set renderer.toneMapping = THREE.NoToneMapping when EffectComposer owns the ToneMapping pass.',
  },
  {
    id: 'THREE-CS-001',
    category: 'rendering',
    severity: 'high',
    title: 'Linear PBR data map assigned SRGBColorSpace',
    remediation: 'Keep normalMap, roughnessMap, metalnessMap, aoMap, and displacementMap in THREE.NoColorSpace (linear).',
  },
  {
    id: 'THREE-UV-001',
    category: 'rendering',
    severity: 'medium',
    title: 'Legacy geometry.attributes.uv2 reference (renamed in Three.js r152+)',
    remediation: 'Replace uv2 with uv1 and set aoMap.channel = 1 / lightMap.channel = 1 where bound to UV1.',
  },
  {
    id: 'THREE-DPR-001',
    category: 'performance',
    severity: 'medium',
    title: 'Uncapped devicePixelRatio passed to setPixelRatio',
    remediation: 'Clamp pixel ratio with Math.min(window.devicePixelRatio, 2) to protect high-DPI and mobile GPUs.',
  },
  {
    id: 'THREE-CLEANUP-001',
    category: 'lifecycle',
    severity: 'high',
    title: 'GPU resource created without .dispose() in same module',
    remediation: 'Dispose PMREMGenerator, WebGLRenderTarget, EffectComposer, geometries, materials, and textures on unmount/teardown.',
  },
  {
    id: 'THREE-CTX-001',
    category: 'lifecycle',
    severity: 'low',
    title: 'Manual WebGLRenderer created without webglcontextlost handler',
    remediation: 'Attach webglcontextlost (event.preventDefault()) and webglcontextrestored listeners on renderer.domElement.',
  },
  {
    id: 'THREE-TRANS-001',
    category: 'performance',
    severity: 'info',
    title: 'Physical transmission used without transmissionResolutionScale cap',
    remediation: 'Set renderer.transmissionResolutionScale = 0.5 (or use thin transparent glazing for windows) to avoid costly full-res extra passes.',
  },
  {
    id: 'RAPIER-DT-001',
    category: 'physics',
    severity: 'high',
    title: 'Physics step invoked with raw delta or without frame-delta clamp',
    remediation: 'Clamp incoming delta to <= 0.05s and step Rapier3D via a fixed-timestep accumulator (1/60 or 1/120) with substep cap.',
  },
  {
    id: 'RAPIER-TRIMESH-001',
    category: 'physics',
    severity: 'critical',
    title: 'Dynamic rigid body paired with concave Trimesh collider',
    remediation: 'Use Cuboid, Ball, Capsule, ConvexHull, or compound primitives for dynamic bodies; reserve Trimesh strictly for fixed static bodies.',
  },
  {
    id: 'RAPIER-FREE-001',
    category: 'lifecycle',
    severity: 'high',
    title: 'Rapier WASM World or EventQueue created without .free() teardown',
    remediation: 'Call eventQueue.free() and world.free() during unmount/dispose to prevent WASM memory leaks.',
  },
  {
    id: 'RAPIER-INIT-001',
    category: 'lifecycle',
    severity: 'low',
    title: 'Async RAPIER.init() without cancellation/StrictMode guard',
    remediation: 'Check an AbortSignal or cancelled flag after await RAPIER.init() before allocating World instances.',
  },
  {
    id: 'BLENDER-API-001',
    category: 'blender',
    severity: 'critical',
    title: 'Removed Blender 4.1+ mesh API usage',
    remediation: 'Replace use_auto_smooth with bpy.ops.object.shade_smooth_by_angle() or WeightedNormal, and read corner_normals instead of calc_normals_split().',
  },
  {
    id: 'BLENDER-BSDF-001',
    category: 'blender',
    severity: 'high',
    title: 'Legacy Blender 3.x Principled BSDF socket name',
    remediation: 'Use Blender 4.x+ socket names: Specular IOR Level, Coat Weight, Coat Roughness, Transmission Weight, Sheen Weight, Subsurface Weight, Emission Color.',
  },
  {
    id: 'BLENDER-GLTF-001',
    category: 'blender',
    severity: 'medium',
    title: 'glTF export missing export_yup, export_apply, or export_extras flag',
    remediation: 'Pass export_yup=True, export_apply=True, and export_extras=True to bpy.ops.export_scene.gltf().',
  },
  {
    id: 'BLENDER-SCALE-001',
    category: 'blender',
    severity: 'medium',
    title: 'Blender export script lacks transform_apply before glTF export',
    remediation: 'Make mesh datablocks single-user and run bpy.ops.object.transform_apply(location=False, rotation=True, scale=True) before export.',
  },
  {
    id: 'THREE-AUDIO-001',
    category: 'audio',
    severity: 'info',
    title: 'AudioContext instantiated without resume() gesture unlock',
    remediation: 'Create or resume AudioContext inside the first pointer/keyboard user gesture handler.',
  },
  {
    id: 'ASSET-OPT-001',
    category: 'assets',
    severity: 'medium',
    title: 'GLB asset exceeds recommended size budget',
    remediation: 'Run @gltf-transform/cli with Draco geometry compression, UASTC KTX2 for normal/ORM maps, and ETC1S KTX2 (<= 2048px) for color maps.',
  },
];

const RULE_BY_ID = new Map(RULES.map((r) => [r.id, r]));

function isSuppressed(lines, lineIdx, ruleId) {
  for (const idx of [lineIdx, lineIdx - 1]) {
    if (idx < 0 || idx >= lines.length) continue;
    const match = IGNORE_DIRECTIVE_RE.exec(lines[idx]);
    if (match && match[1] === ruleId) return true;
  }
  return false;
}

function lineNumberAt(text, index) {
  let line = 1;
  for (let i = 0; i < index; i += 1) {
    if (text.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function stripJsComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:\\])\/\/.*$/gm, (m, prefix) => prefix + ' '.repeat(m.length - prefix.length));
}

function stripPyComments(source) {
  return source.replace(/#.*$/gm, (m) => ' '.repeat(m.length));
}

function extractCallBlocks(source, triggerRe) {
  const blocks = [];
  triggerRe.lastIndex = 0;
  let match;
  while ((match = triggerRe.exec(source)) !== null) {
    const startIdx = match.index;
    const braceStart = source.indexOf('{', match.index + match[0].length - 1);
    if (braceStart === -1) continue;
    let depth = 0;
    let endIdx = -1;
    for (let i = braceStart; i < source.length; i += 1) {
      const ch = source[i];
      if (ch === '{') depth += 1;
      else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          endIdx = i;
          break;
        }
      }
    }
    if (endIdx !== -1) {
      blocks.push({ startIdx, braceStart, endIdx, body: source.slice(braceStart, endIdx + 1) });
    }
  }
  return blocks;
}

function extractCallArgs(source, startIndex) {
  const openIdx = source.indexOf('(', startIndex);
  if (openIdx === -1) return '';
  let depth = 0;
  for (let i = openIdx; i < source.length; i += 1) {
    if (source[i] === '(') depth += 1;
    else if (source[i] === ')') {
      depth -= 1;
      if (depth === 0) return source.slice(openIdx + 1, i);
    }
  }
  return '';
}

function pushFinding(findings, rawLines, relFile, ruleId, line, snippet) {
  if (isSuppressed(rawLines, line - 1, ruleId)) return;
  const rule = RULE_BY_ID.get(ruleId);
  findings.push({
    ruleId,
    severity: rule.severity,
    category: rule.category,
    title: rule.title,
    remediation: rule.remediation,
    file: relFile,
    line,
    snippet: snippet.trim().slice(0, 140),
  });
}

function scanCodeFile(content, relFile, findings) {
  const rawLines = content.split(/\r?\n/);
  const clean = stripJsComments(content);
  const isExemptPrimFile = /(?:debug|helper|proxy|gizmo|sky|collider)/i.test(relFile);

  // THREE-PRIM-001
  if (!isExemptPrimFile) {
    const primRe = /\bnew\s+THREE\.(?:Box|Cylinder|Cone|Sphere|Torus)Geometry\s*\(|<(?:box|cylinder|cone|sphere|torus)Geometry\b/g;
    for (const m of clean.matchAll(primRe)) {
      const line = lineNumberAt(clean, m.index);
      const lineText = rawLines[line - 1] ?? '';
      if (/wireframe/i.test(lineText)) continue;
      pushFinding(findings, rawLines, relFile, 'THREE-PRIM-001', line, lineText);
    }
  }

  // THREE-MAT-001
  const matRe = /\bnew\s+THREE\.(?:MeshBasic|MeshLambert|MeshPhong)Material\b|<(?:meshBasic|meshLambert|meshPhong)Material\b/g;
  for (const m of clean.matchAll(matRe)) {
    const line = lineNumberAt(clean, m.index);
    pushFinding(findings, rawLines, relFile, 'THREE-MAT-001', line, rawLines[line - 1] ?? '');
  }

  // Loop-body rules: THREE-ALLOC-001 & THREE-STATE-001
  const stateSetters = new Set();
  for (const sm of clean.matchAll(/const\s*\[\s*[a-zA-Z0-9_]+\s*,\s*(set[A-Z][a-zA-Z0-9_]*)\s*\]\s*=\s*(?:React\.)?useState\b/g)) {
    stateSetters.add(sm[1]);
  }
  const loopBlocks = extractCallBlocks(clean, /\b(?:useFrame|requestAnimationFrame)\s*\(/g);
  const allocRe = /\bnew\s+THREE\.(?:Vector[234]|Quaternion|Matrix[34]|Euler|Box3|Color|Raycaster)\b/g;
  for (const block of loopBlocks) {
    for (const am of block.body.matchAll(allocRe)) {
      const absIdx = block.braceStart + am.index;
      const line = lineNumberAt(clean, absIdx);
      pushFinding(findings, rawLines, relFile, 'THREE-ALLOC-001', line, rawLines[line - 1] ?? '');
    }
    const callRe = /\b(setState|set[A-Z][a-zA-Z0-9_]*)\s*\(/g;
    for (const cm of block.body.matchAll(callRe)) {
      if (cm[1] === 'setState' || stateSetters.has(cm[1])) {
        const absIdx = block.braceStart + cm.index;
        const line = lineNumberAt(clean, absIdx);
        pushFinding(findings, rawLines, relFile, 'THREE-STATE-001', line, rawLines[line - 1] ?? '');
      }
    }
  }

  // THREE-SHADOW-001
  for (const sm of clean.matchAll(/<ContactShadows\b[^>]*>/g)) {
    const tag = sm[0];
    if (!/\bframes\s*=/.test(tag) || /\bframes\s*=\s*\{\s*Infinity\s*\}/.test(tag)) {
      const line = lineNumberAt(clean, sm.index);
      pushFinding(findings, rawLines, relFile, 'THREE-SHADOW-001', line, tag);
    }
  }

  // THREE-TONE-001 (skip explicit NoToneMapping ternary guard)
  const hasComposerTone = /<ToneMapping\b|\bnew\s+ToneMappingEffect\b/.test(clean);
  if (hasComposerTone) {
    const toneAssignRe = /toneMapping\s*[:=]\s*THREE\.(?:ACESFilmic|AgX)ToneMapping\b/g;
    for (const tm of clean.matchAll(toneAssignRe)) {
      const line = lineNumberAt(clean, tm.index);
      const lineText = rawLines[line - 1] ?? '';
      if (/NoToneMapping/.test(lineText)) continue;
      pushFinding(findings, rawLines, relFile, 'THREE-TONE-001', line, lineText);
    }
  }

  // THREE-CS-001
  const directCsRe = /\b(?:normalMap|roughnessMap|metalnessMap|aoMap|displacementMap)\s*\.colorSpace\s*=\s*THREE\.SRGBColorSpace\b/g;
  for (const cm of clean.matchAll(directCsRe)) {
    const line = lineNumberAt(clean, cm.index);
    pushFinding(findings, rawLines, relFile, 'THREE-CS-001', line, rawLines[line - 1] ?? '');
  }
  const srgbVars = new Set();
  for (const vm of clean.matchAll(/\b([a-zA-Z_$][a-zA-Z0-9_$]*)\.colorSpace\s*=\s*THREE\.SRGBColorSpace\b/g)) {
    srgbVars.add(vm[1]);
  }
  if (srgbVars.size > 0) {
    const slotRe = /\b(?:normalMap|roughnessMap|metalnessMap|aoMap|displacementMap)\s*:\s*([a-zA-Z_$][a-zA-Z0-9_$]*)\b/g;
    for (const sm of clean.matchAll(slotRe)) {
      if (srgbVars.has(sm[1])) {
        const line = lineNumberAt(clean, sm.index);
        pushFinding(findings, rawLines, relFile, 'THREE-CS-001', line, rawLines[line - 1] ?? '');
      }
    }
  }

  // THREE-UV-001
  for (const um of clean.matchAll(/\b(?:attributes|geometry)\.uv2\b/g)) {
    const line = lineNumberAt(clean, um.index);
    pushFinding(findings, rawLines, relFile, 'THREE-UV-001', line, rawLines[line - 1] ?? '');
  }

  // THREE-DPR-001
  for (const dm of clean.matchAll(/\.setPixelRatio\(\s*window\.devicePixelRatio\s*\)/g)) {
    const line = lineNumberAt(clean, dm.index);
    pushFinding(findings, rawLines, relFile, 'THREE-DPR-001', line, rawLines[line - 1] ?? '');
  }

  // THREE-CLEANUP-001
  const gpuMatch = /\bnew\s+(?:THREE\.PMREMGenerator|THREE\.WebGLRenderTarget|EffectComposer)\s*\(/.exec(clean);
  if (gpuMatch && !/\.dispose\s*\(/.test(clean)) {
    const line = lineNumberAt(clean, gpuMatch.index);
    pushFinding(findings, rawLines, relFile, 'THREE-CLEANUP-001', line, rawLines[line - 1] ?? '');
  }

  // THREE-CTX-001
  const renMatch = /\bnew\s+THREE\.WebGLRenderer\s*\(/.exec(clean);
  if (renMatch && !/webglcontextlost/.test(clean)) {
    const line = lineNumberAt(clean, renMatch.index);
    pushFinding(findings, rawLines, relFile, 'THREE-CTX-001', line, rawLines[line - 1] ?? '');
  }

  // THREE-TRANS-001
  const transMatch = /\btransmission\s*[:=]\s*\{?\s*(?:0?\.[1-9]|1(?:\.0)?)/.exec(clean);
  if (transMatch && !/transmissionResolutionScale/.test(clean)) {
    const line = lineNumberAt(clean, transMatch.index);
    pushFinding(findings, rawLines, relFile, 'THREE-TRANS-001', line, rawLines[line - 1] ?? '');
  }

  // RAPIER-DT-001
  for (const wm of clean.matchAll(/\.step\s*\(([^)]*)\)/g)) {
    const arg = wm[1].trim();
    const isWorldStep = /\bworld\.step\s*\(/.test(clean.slice(Math.max(0, wm.index - 12), wm.index + 8));
    if (!isWorldStep) continue;
    const rawDeltaPassed = /\b(?:rawDelta|delta|dt)\b/.test(arg) && !/Math\.min/.test(arg);
    const missingClampInFile = arg.length === 0 && !/Math\.min\s*\(/.test(clean);
    if (rawDeltaPassed || missingClampInFile) {
      const line = lineNumberAt(clean, wm.index);
      pushFinding(findings, rawLines, relFile, 'RAPIER-DT-001', line, rawLines[line - 1] ?? '');
    }
  }

  // RAPIER-TRIMESH-001
  const hasDynamic = /\bRigidBodyDesc\.dynamic\s*\(|\btype\s*=\s*["']dynamic["']/.test(clean);
  const trimeshMatch = /\bColliderDesc\.trimesh\s*\(|\bcolliders\s*=\s*["']trimesh["']/.exec(clean);
  const guardsTrimesh = /bodyType\s*!==\s*['"]fixed['"]/.test(clean);
  if (hasDynamic && trimeshMatch && !guardsTrimesh) {
    const line = lineNumberAt(clean, trimeshMatch.index);
    pushFinding(findings, rawLines, relFile, 'RAPIER-TRIMESH-001', line, rawLines[line - 1] ?? '');
  }

  // RAPIER-FREE-001
  const rapierAlloc = /\bnew\s+RAPIER\.(?:World|EventQueue)\s*\(/.exec(clean);
  if (rapierAlloc && !/\.free\s*\(/.test(clean)) {
    const line = lineNumberAt(clean, rapierAlloc.index);
    pushFinding(findings, rawLines, relFile, 'RAPIER-FREE-001', line, rawLines[line - 1] ?? '');
  }

  // RAPIER-INIT-001
  const initMatch = /\bRAPIER\.init\s*\(/.exec(clean);
  if (initMatch && !/\b(?:abort|aborted|cancel|cancelled|canceled|isMounted|mounted)\b/i.test(clean)) {
    const line = lineNumberAt(clean, initMatch.index);
    pushFinding(findings, rawLines, relFile, 'RAPIER-INIT-001', line, rawLines[line - 1] ?? '');
  }

  // THREE-AUDIO-001
  const audioMatch = /\bnew\s+(?:window\.)?AudioContext\s*\(/.exec(clean);
  if (audioMatch && !/\.resume\s*\(/.test(clean)) {
    const line = lineNumberAt(clean, audioMatch.index);
    pushFinding(findings, rawLines, relFile, 'THREE-AUDIO-001', line, rawLines[line - 1] ?? '');
  }
}

function scanPythonFile(content, relFile, findings) {
  const rawLines = content.split(/\r?\n/);
  const clean = stripPyComments(content);
  if (!/\bbpy\b/.test(clean)) return;

  // BLENDER-API-001
  for (const m of clean.matchAll(/\.use_auto_smooth\b|\.calc_normals_split\s*\(/g)) {
    const line = lineNumberAt(clean, m.index);
    pushFinding(findings, rawLines, relFile, 'BLENDER-API-001', line, rawLines[line - 1] ?? '');
  }

  // BLENDER-BSDF-001
  const bsdfRe = /\.inputs\[\s*['"](?:Clearcoat|Clearcoat Roughness|Transmission|Sheen|Subsurface|Specular|Emission)['"]\s*\]/g;
  for (const m of clean.matchAll(bsdfRe)) {
    const line = lineNumberAt(clean, m.index);
    pushFinding(findings, rawLines, relFile, 'BLENDER-BSDF-001', line, rawLines[line - 1] ?? '');
  }

  // BLENDER-GLTF-001 & BLENDER-SCALE-001
  const gltfRe = /bpy\.ops\.export_scene\.gltf\s*\(/g;
  let sawExport = false;
  let firstExportLine = 1;
  for (const m of clean.matchAll(gltfRe)) {
    sawExport = true;
    const line = lineNumberAt(clean, m.index);
    firstExportLine = line;
    const args = extractCallArgs(clean, m.index);
    const missing = [];
    if (!/export_yup\s*=\s*True/.test(args)) missing.push('export_yup=True');
    if (!/export_apply\s*=\s*True/.test(args)) missing.push('export_apply=True');
    if (!/export_extras\s*=\s*True/.test(args)) missing.push('export_extras=True');
    if (missing.length > 0) {
      pushFinding(findings, rawLines, relFile, 'BLENDER-GLTF-001', line, `Missing ${missing.join(', ')}`);
    }
  }
  if (sawExport && !/transform_apply\s*\(/.test(clean)) {
    pushFinding(findings, rawLines, relFile, 'BLENDER-SCALE-001', firstExportLine, rawLines[firstExportLine - 1] ?? '');
  }
}

function collectFiles(targetPath, rootDir, excludes, out) {
  const stat = fs.statSync(targetPath);
  const rel = path.relative(rootDir, targetPath).replaceAll('\\', '/');
  if (excludes.some((prefix) => rel === prefix || rel.startsWith(`${prefix}/`))) {
    return;
  }
  if (stat.isFile()) {
    out.push(targetPath);
    return;
  }
  for (const entry of fs.readdirSync(targetPath, { withFileTypes: true })) {
    if (IGNORED_DIRS.has(entry.name)) continue;
    collectFiles(path.join(targetPath, entry.name), rootDir, excludes, out);
  }
}

export function computeScore(findings) {
  let score = 100;
  for (const f of findings) {
    score -= SEVERITY_PENALTY[f.severity] ?? 0;
  }
  return Math.max(0, score);
}

export function scanPath(targetPaths, options = {}) {
  const paths = Array.isArray(targetPaths) ? targetPaths : [targetPaths];
  const rootDir = options.rootDir ? path.resolve(options.rootDir) : path.resolve(paths[0]);
  const excludes = (options.exclude ?? []).map((p) => p.replaceAll('\\', '/').replace(/\/+$/, ''));
  const maxGlbBytes = (options.maxGlbMb ?? 10) * 1024 * 1024;
  const maxTotalBytes = (options.maxTotalMb ?? 25) * 1024 * 1024;

  const files = [];
  for (const p of paths) {
    const abs = path.resolve(p);
    if (!fs.existsSync(abs)) throw new Error(`Target path does not exist: ${abs}`);
    collectFiles(abs, rootDir, excludes, files);
  }

  const findings = [];
  let glbCount = 0;
  let glbTotalBytes = 0;

  for (const fileAbs of files) {
    const rel = path.relative(rootDir, fileAbs).replaceAll('\\', '/') || path.basename(fileAbs);
    const ext = path.extname(fileAbs).toLowerCase();

    if (ext === '.glb') {
      const size = fs.statSync(fileAbs).size;
      glbCount += 1;
      glbTotalBytes += size;
      if (size > maxGlbBytes) {
        const mb = (size / (1024 * 1024)).toFixed(2);
        pushFinding(findings, [], rel, 'ASSET-OPT-001', 1, `${mb} MB exceeds ${options.maxGlbMb ?? 10} MB per-file budget`);
      }
      continue;
    }

    if (CODE_EXTS.has(ext)) {
      scanCodeFile(fs.readFileSync(fileAbs, 'utf8'), rel, findings);
    } else if (PY_EXTS.has(ext)) {
      scanPythonFile(fs.readFileSync(fileAbs, 'utf8'), rel, findings);
    }
  }

  if (glbTotalBytes > maxTotalBytes) {
    const totalMb = (glbTotalBytes / (1024 * 1024)).toFixed(2);
    pushFinding(
      findings,
      [],
      'public/assets/models',
      'ASSET-OPT-001',
      1,
      `Total GLB bundle ${totalMb} MB exceeds ${options.maxTotalMb ?? 25} MB budget`,
    );
  }

  findings.sort((a, b) => (SEVERITY_ORDER[b.severity] - SEVERITY_ORDER[a.severity]) || a.file.localeCompare(b.file) || (a.line - b.line));

  const counts = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
  for (const f of findings) counts[f.severity] += 1;

  return {
    filesScanned: files.length,
    glbCount,
    glbTotalBytes,
    score: computeScore(findings),
    counts,
    findings,
  };
}

export function toSarif(result) {
  return {
    $schema: 'https://raw.githubusercontent.com/oasis-tcs/sarif-spec/master/Schemata/sarif-schema-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'ultra-realistic-3d-engineer',
            informationUri: 'https://github.com/rudradubey1179-collab/3d-engineer-skill',
            version: '1.0.0',
            rules: RULES.map((r) => ({
              id: r.id,
              shortDescription: { text: r.title },
              fullDescription: { text: r.remediation },
              defaultConfiguration: { level: SARIF_LEVEL[r.severity] },
              properties: { category: r.category, severity: r.severity },
            })),
          },
        },
        results: result.findings.map((f) => ({
          ruleId: f.ruleId,
          level: SARIF_LEVEL[f.severity],
          message: { text: `${f.title}. ${f.remediation}` },
          locations: [
            {
              physicalLocation: {
                artifactLocation: { uri: f.file },
                region: { startLine: Math.max(1, f.line) },
              },
            },
          ],
        })),
      },
    ],
  };
}

export function formatReport(result, format) {
  if (format === 'json') return JSON.stringify(result, null, 2);
  if (format === 'sarif') return JSON.stringify(toSarif(result), null, 2);

  if (format === 'markdown') {
    const lines = [
      '## 3D Engineering Static Audit',
      `- **Score:** ${result.score}/100 | **Files:** ${result.filesScanned} | **GLBs:** ${result.glbCount} (${(result.glbTotalBytes / (1024 * 1024)).toFixed(2)} MB)`,
      `- **Findings:** ${result.counts.critical} critical, ${result.counts.high} high, ${result.counts.medium} medium, ${result.counts.low} low, ${result.counts.info} info`,
      '',
    ];
    if (result.findings.length === 0) {
      lines.push('No issues detected.');
      return lines.join('\n');
    }
    for (const f of result.findings) {
      lines.push(`- \`[${f.severity.toUpperCase()}]\` **${f.ruleId}** \`${f.file}:${f.line}\` — ${f.title}`);
      lines.push(`  - Fix: ${f.remediation}`);
    }
    return lines.join('\n');
  }

  const lines = [
    `3D Audit Score: ${result.score}/100 (files: ${result.filesScanned}, glbs: ${result.glbCount}, findings: ${result.findings.length})`,
  ];
  for (const f of result.findings) {
    lines.push(`[${f.severity.toUpperCase()}] ${f.ruleId} ${f.file}:${f.line} — ${f.title}`);
  }
  return lines.join('\n');
}

function parseCliArgs(argv) {
  const targets = [];
  let format = 'text';
  let failOn = 'high';
  let exclude = [];
  let maxGlbMb = 10;
  let maxTotalMb = 25;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--format') format = argv[++i] ?? 'text';
    else if (arg === '--fail-on') failOn = argv[++i] ?? 'high';
    else if (arg === '--exclude') exclude = (argv[++i] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    else if (arg === '--max-glb-mb') maxGlbMb = Number(argv[++i]);
    else if (arg === '--max-total-mb') maxTotalMb = Number(argv[++i]);
    else if (arg === '--help' || arg === '-h') {
      process.stdout.write(
        'Usage: node scripts/audit-3d-project.mjs <paths...> [--format text|markdown|json|sarif] [--fail-on critical|high|medium|low|none] [--exclude a,b] [--max-glb-mb 10] [--max-total-mb 25]\n',
      );
      process.exit(0);
    } else {
      targets.push(arg);
    }
  }
  if (targets.length === 0) targets.push('.');
  return { targets, format, failOn, exclude, maxGlbMb, maxTotalMb };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = parseCliArgs(process.argv.slice(2));
  const result = scanPath(args.targets, {
    rootDir: process.cwd(),
    exclude: args.exclude,
    maxGlbMb: args.maxGlbMb,
    maxTotalMb: args.maxTotalMb,
  });
  process.stdout.write(`${formatReport(result, args.format)}\n`);
  if (args.failOn !== 'none') {
    const threshold = SEVERITY_ORDER[args.failOn] ?? SEVERITY_ORDER.high;
    const failed = result.findings.some((f) => SEVERITY_ORDER[f.severity] >= threshold);
    if (failed) process.exit(1);
  }
}
