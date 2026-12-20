#!/usr/bin/env node
/**
 * Validates SKILL.md frontmatter, progressive-disclosure line budget,
 * internal relative links, rule metadata, and clean dogfood scan of
 * reference runtime/Blender examples.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RULES, scanPath } from './audit-3d-project.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAX_SKILL_LINES = 320;
const LINK_RE = /\[[^\]]+\]\((\.[^)#\s]+)(?:#[^)]*)?\)/g;

function parseFrontmatter(content) {
  if (!content.startsWith('---\n') && !content.startsWith('---\r\n')) return null;
  const end = content.indexOf('\n---', 3);
  if (end === -1) return null;
  const block = content.slice(4, end).trim();
  const nameMatch = block.match(/^name:\s*([a-z0-9-]+)\s*$/m);
  const descMatch = block.match(/^description:\s*(?:>-\s*\r?\n((?:[ \t]+.*\r?\n?)+)|(.+))$/m);
  const description = descMatch
    ? (descMatch[1] ?? descMatch[2]).replace(/\s+/g, ' ').trim()
    : '';
  return { name: nameMatch?.[1] ?? '', description };
}

function validateMarkdownLinks(fileAbs, rootDir, errors) {
  const content = fs.readFileSync(fileAbs, 'utf8');
  const dir = path.dirname(fileAbs);
  const relFile = path.relative(rootDir, fileAbs).replaceAll('\\', '/');

  for (const match of content.matchAll(LINK_RE)) {
    const rawLink = match[1];
    const resolved = path.resolve(dir, rawLink);
    if (resolved !== rootDir && !resolved.startsWith(`${rootDir}${path.sep}`)) {
      errors.push(`${relFile}: link escapes repo root -> ${rawLink}`);
      continue;
    }
    if (!fs.existsSync(resolved)) {
      errors.push(`${relFile}: broken relative link -> ${rawLink}`);
    }
  }
}

export function validateSkill(rootDir = REPO_ROOT) {
  const errors = [];
  const skillPath = path.join(rootDir, 'SKILL.md');
  if (!fs.existsSync(skillPath)) return ['Missing SKILL.md at repo root'];

  const skillText = fs.readFileSync(skillPath, 'utf8');
  const lineCount = skillText.split(/\r?\n/).length;
  if (lineCount > MAX_SKILL_LINES) {
    errors.push(`SKILL.md has ${lineCount} lines (budget: <= ${MAX_SKILL_LINES} for progressive disclosure)`);
  }

  const fm = parseFrontmatter(skillText);
  if (!fm) {
    errors.push('SKILL.md missing valid YAML frontmatter');
  } else {
    if (!fm.name || !/^[a-z0-9-]+$/.test(fm.name)) {
      errors.push(`Invalid frontmatter name: "${fm.name}"`);
    }
    if (!fm.description || fm.description.length > 1024) {
      errors.push(`Frontmatter description missing or exceeds 1024 chars (${fm.description.length})`);
    }
  }

  const mdFiles = [skillPath];
  const readmePath = path.join(rootDir, 'README.md');
  if (fs.existsSync(readmePath)) mdFiles.push(readmePath);
  const refsDir = path.join(rootDir, 'references');
  if (fs.existsSync(refsDir)) {
    for (const entry of fs.readdirSync(refsDir)) {
      if (entry.endsWith('.md')) mdFiles.push(path.join(refsDir, entry));
    }
  }
  for (const md of mdFiles) {
    validateMarkdownLinks(md, rootDir, errors);
  }

  const seenIds = new Set();
  const validSeverities = new Set(['critical', 'high', 'medium', 'low', 'info']);
  for (const rule of RULES) {
    if (seenIds.has(rule.id)) errors.push(`Duplicate rule ID: ${rule.id}`);
    seenIds.add(rule.id);
    if (!validSeverities.has(rule.severity)) errors.push(`Invalid severity on ${rule.id}: ${rule.severity}`);
    if (!/^(?:THREE|RAPIER|BLENDER|ASSET)-[A-Z]+-\d{3}$/.test(rule.id)) {
      errors.push(`Rule ID violates naming scheme: ${rule.id}`);
    }
    if (!rule.title || !rule.remediation || !rule.category) {
      errors.push(`Missing metadata on ${rule.id}`);
    }
  }

  // Dogfood the auditor across reference examples and repo scripts
  const dogfood = scanPath(
    [path.join(rootDir, 'examples', 'runtime'), path.join(rootDir, 'examples', 'blender')],
    { rootDir },
  );
  for (const f of dogfood.findings) {
    errors.push(`Dogfood finding: [${f.severity}] ${f.ruleId} ${f.file}:${f.line} — ${f.title}`);
  }

  return errors;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const errors = validateSkill(REPO_ROOT);
  if (errors.length > 0) {
    for (const err of errors) process.stderr.write(`FAIL: ${err}\n`);
    process.exit(1);
  }
  process.stdout.write(`PASS: SKILL.md, references, ${RULES.length} audit rules, and dogfood scan validated cleanly.\n`);
}
