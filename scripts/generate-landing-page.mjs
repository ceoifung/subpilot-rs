#!/usr/bin/env node
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) {
      args[key] = 'true';
    } else {
      args[key] = next;
      i += 1;
    }
  }
  return args;
}

function normalizeRepo(value) {
  return String(value)
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/\/+$/, '');
}

const args = parseArgs(process.argv.slice(2));
const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));

const version = args.version || pkg.version;
const tag = args.tag || `v${version}`;
const repo = normalizeRepo(args.repo || 'ceoifung/subpilot-rs');
const date = args.date || new Date().toISOString().slice(0, 10);
const templatePath = path.resolve(root, args.template || 'doc/index.template.html');
const outPath = path.resolve(root, args.out || 'doc/index.html');

const repoUrl = `https://github.com/${repo}`;
const releaseUrl = `${repoUrl}/releases`;
const latestUrl = `${releaseUrl}/latest`;
const licenseUrl = `${repoUrl}/blob/main/LICENSE`;
const downloadBase = `${releaseUrl}/download/${encodeURIComponent(tag)}`;

function assetUrl(name) {
  return `${downloadBase}/${encodeURIComponent(name)}`;
}

const replacements = {
  VERSION: version,
  DATE: date,
  TAG: tag,
  REPO: repo,
  REPO_URL: repoUrl,
  RELEASE_URL: releaseUrl,
  LATEST_URL: latestUrl,
  LICENSE_URL: licenseUrl,
  WIN_CPU_URL: assetUrl(`SubPilot-${version}-windows-x86_64-cpu-setup.exe`),
  WIN_GPU_URL: assetUrl(`SubPilot-${version}-windows-x86_64-gpu-setup.exe`),
  LINUX_CPU_DEB_URL: assetUrl(`SubPilot_${version}_amd64-cpu.deb`),
  LINUX_CPU_APPIMAGE_URL: assetUrl(`SubPilot_${version}_amd64-cpu.AppImage`),
  LINUX_GPU_DEB_URL: assetUrl(`SubPilot_${version}_amd64-gpu.deb`),
  LINUX_GPU_APPIMAGE_URL: assetUrl(`SubPilot_${version}_amd64-gpu.AppImage`),
};

let html = await readFile(templatePath, 'utf8');
for (const [key, value] of Object.entries(replacements)) {
  html = html.replaceAll(`{{${key}}}`, value);
}

const leftover = html.match(/\{\{[A-Z0-9_]+\}\}/g);
if (leftover) {
  throw new Error(`Unresolved landing page placeholders: ${[...new Set(leftover)].join(', ')}`);
}

await mkdir(path.dirname(outPath), { recursive: true });
await writeFile(outPath, html, 'utf8');
process.stdout.write(`Generated ${path.relative(root, outPath)} for ${tag}\n`);
