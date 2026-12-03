import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, execFileSync } from 'node:child_process';

const project = fileURLToPath(new URL('../', import.meta.url));
const hasClang = dir => dir && ['libclang.dll', 'clang.dll'].some(name => fs.existsSync(path.join(dir, name)));
const hasCuda = dir => dir && fs.existsSync(path.join(dir, 'bin', 'nvcc.exe'));

export function prepareEnvironment(mode, input = process.env, root = project, platform = process.platform) {
  const env = { ...input };
  if (platform !== 'win32') return env;
  if (env.LIBCLANG_PATH && !hasClang(env.LIBCLANG_PATH)) {
    throw Error('LIBCLANG_PATH 指向的目录没有 libclang.dll / clang.dll，请修正该变量。');
  }
  env.LIBCLANG_PATH ||= [
    path.join(root, '.local-tools/libclang/clang/native'),
    path.join(env.ProgramFiles || 'C:/Program Files', 'LLVM/bin'),
    path.join(env.USERPROFILE || '', 'scoop/apps/llvm/current/bin'),
  ].find(hasClang);
  if (!env.LIBCLANG_PATH) {
    throw Error('CPU/GPU 源码编译都需要 libclang。安装 LLVM 并设置 LIBCLANG_PATH，或在项目根运行：python -m pip install libclang --target .local-tools/libclang');
  }
  if (mode === 'gpu') {
    const cudaHome = path.join(env.ProgramFiles || 'C:/Program Files', 'NVIDIA GPU Computing Toolkit/CUDA');
    const installed = fs.existsSync(cudaHome) ? fs.readdirSync(cudaHome)
      .filter(name => /^v\d+(\.\d+)*$/.test(name))
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
      .map(name => path.join(cudaHome, name)) : [];
    const explicit = env.SUBPILOT_CUDA_DIR || (env.CUDACXX && path.dirname(path.dirname(env.CUDACXX)));
    if (explicit && !hasCuda(explicit)) throw Error('指定的 CUDA 工具链中找不到 bin/nvcc.exe。');
    const cuda = explicit || [...installed, env.CUDA_PATH].find(hasCuda);
    if (!cuda) throw Error('GPU 识别源码编译需要 NVIDIA CUDA Toolkit；不使用GPU时请运行 npm run dev:cpu。');
    env.CUDA_PATH = cuda;
    env.CUDACXX = path.join(cuda, 'bin/nvcc.exe');
    const pathKey = Object.keys(env).find(key => key.toLowerCase() === 'path') || 'Path';
    env[pathKey] = `${path.join(cuda, 'bin')}${path.delimiter}${env[pathKey] || ''}`;
    if (!env.CUDAARCHS) {
      try {
        const caps = execFileSync('nvidia-smi', ['--query-gpu=compute_cap', '--format=csv,noheader,nounits'], { encoding: 'utf8', timeout: 2000, windowsHide: true });
        const arches = [...new Set(caps.trim().split(/\r?\n/).map(s => s.trim()).filter(s => /^\d+\.\d+$/.test(s)).map(s => s.replace('.', '')))];
        if (arches.length) env.CUDAARCHS = arches.join(';');
      } catch { /* 未安装驱动/探测失败时保留构建系统默认架构。 */ }
    }
  }
  // Keep the repository models authoritative; otherwise reuse models downloaded by the app.
  if (!env.SUBPILOT_MODELS_DIR && !fs.existsSync(path.join(root, 'models')) && env.APPDATA) {
    const downloaded = path.join(env.APPDATA, 'subpilot/models');
    if (fs.existsSync(path.join(downloaded, 'whisper-turbo/ggml-model.bin'))) env.SUBPILOT_MODELS_DIR = downloaded;
  }
  return env;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [mode, command, ...extra] = process.argv.slice(2);
  try {
    if (!['cpu', 'gpu'].includes(mode) || !['dev', 'build'].includes(command)) throw Error('Usage: desktop.mjs cpu|gpu dev|build [Tauri options]');
    const env = prepareEnvironment(mode);
    console.log(`[SubPilot] ${mode === 'gpu' ? 'GPU识别 / CPU翻译' : 'CPU识别 / CPU翻译'} 构建`);
    if (env.LIBCLANG_PATH) console.log(`[SubPilot] libclang: ${env.LIBCLANG_PATH}`);
    if (mode === 'gpu') console.log(`[SubPilot] CUDA: ${env.CUDA_PATH || '系统工具链'}；架构: ${env.CUDAARCHS || '构建系统默认'}`);
    if (!extra.includes('--check')) {
      // 更新源按变体分离：CPU/GPU 各自嵌入 latest-cpu.json / latest-gpu.json 的 endpoint。
      // tauri.conf.json 里的默认 endpoint 仅作兜底；正式 build 用 --config 覆盖为对应变体。
      // 发布构建（SUBPILOT_RELEASE_BUILD=1，CI 注入）再叠加 release.conf.json 生成签名更新产物；
      // 本地 build:cpu/build:gpu 不生成更新产物，避免无签名密钥时构建失败。
      const configs = [];
      if (command === 'build') {
        configs.push('--config', path.join(project, `src-tauri/updater.${mode}.json`));
        if (env.SUBPILOT_RELEASE_BUILD === '1') {
          configs.push('--config', path.join(project, 'src-tauri/release.conf.json'));
        }
      }
      const args = [path.join(project, 'node_modules/@tauri-apps/cli/tauri.js'), command, ...(mode === 'gpu' ? ['--features', 'cuda-whisper'] : []), ...configs, ...extra];
      const child = spawn(process.execPath, args, { cwd: project, env, stdio: 'inherit', windowsHide: true });
      child.on('error', error => { console.error(error.message); process.exitCode = 1; });
      child.on('exit', (code, signal) => { process.exitCode = code ?? (signal ? 1 : 0); });
    }
  } catch (error) {
    console.error(`[SubPilot] ${error.message}`);
    process.exitCode = 1;
  }
}
