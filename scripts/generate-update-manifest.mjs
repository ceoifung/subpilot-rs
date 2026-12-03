/**
 * 生成 Tauri updater 清单（latest-cpu.json / latest-gpu.json）。
 *
 * Tauri v2（createUpdaterArtifacts: true）不再产出 .nsis.zip / .AppImage.tar.gz：
 * 更新产物就是安装包本身，签名是同名 .sig。各构建任务把以下资产上传到同一目录：
 *   SubPilot-<version>-windows-x86_64-<variant>-setup.exe(.sig)
 *   SubPilot_<version>_amd64-<variant>.AppImage(.sig)
 * 其中 variant=cpu|gpu。.deb 仅作手动下载，不进清单。
 *
 * 用法（汇总发布任务里）：
 *   node scripts/generate-update-manifest.mjs \
 *     --version 0.2.2 --tag v0.2.2 --notes RELEASE_NOTES_PATH \
 *     --repo ceoifung/subpilot-rs --assets-dir ./release-assets --out-dir ./manifests
 *
 * 关键约束：signature 字段必须是 .sig 文件的内容本身，不是路径或 URL。
 */
import fs from 'node:fs';
import path from 'node:path';

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const key = argv[i].slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) out[key] = true;
      else { out[key] = next; i++; }
    }
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const version = String(args.version || '').replace(/^v/, '');
const tag = args.tag || (version ? `v${version}` : '');
const repo = args.repo || 'ceoifung/subpilot-rs';
const assetsDir = path.resolve(args['assets-dir'] || 'release-assets');
const outDir = path.resolve(args['out-dir'] || 'manifests');
const notes = args.notes && args.notes !== true && fs.existsSync(args.notes)
  ? fs.readFileSync(args.notes, 'utf8').trim()
  : '';

if (!version) {
  console.error('[manifest] 缺少 --version');
  process.exit(1);
}
if (!fs.existsSync(assetsDir)) {
  console.error(`[manifest] 资产目录不存在: ${assetsDir}`);
  process.exit(1);
}

fs.mkdirSync(outDir, { recursive: true });

/** Tauri updater 静态清单的 platform key（JS 端按 {os}-{arch} 查找）。 */
const PLATFORM_KEYS = ['windows-x86_64', 'linux-x86_64', 'linux-aarch64'];

/** 各平台进入清单的安装包资产名；linux-aarch64 暂无构建产物。 */
function installerAsset(variant, platformKey) {
  if (platformKey === 'windows-x86_64') return `SubPilot-${version}-windows-x86_64-${variant}-setup.exe`;
  if (platformKey === 'linux-x86_64') return `SubPilot_${version}_amd64-${variant}.AppImage`;
  return null;
}

const files = fs.readdirSync(assetsDir);
const pubDate = new Date().toISOString();

function buildManifest(variant) {
  const platforms = {};
  for (const platformKey of PLATFORM_KEYS) {
    const base = installerAsset(variant, platformKey);
    if (!base || !files.includes(base)) continue;
    const sigFile = `${base}.sig`;
    if (!files.includes(sigFile)) {
      console.warn(`[manifest] 跳过 ${base}: 缺少签名 ${sigFile}`);
      continue;
    }
    const signature = fs.readFileSync(path.join(assetsDir, sigFile), 'utf8').trim();
    const url = `https://github.com/${repo}/releases/download/${tag}/${base}`;
    platforms[platformKey] = { signature, url };
    console.log(`[manifest] ${variant} ${platformKey}: ${base}`);
  }
  return { version, notes, pub_date: pubDate, platforms };
}

let failed = false;
for (const variant of ['cpu', 'gpu']) {
  const manifest = buildManifest(variant);
  const platformCount = Object.keys(manifest.platforms).length;
  if (platformCount === 0) {
    console.error(`[manifest] ${variant} 清单没有任何平台产物，请检查资产命名与上传。`);
    failed = true;
    continue;
  }
  const outPath = path.join(outDir, `latest-${variant}.json`);
  fs.writeFileSync(outPath, JSON.stringify(manifest, null, 2) + '\n');
  console.log(`[manifest] 写入 ${outPath}（${platformCount} 个平台）`);
}

if (failed) process.exit(1);
