// 仅由/player-repro注入，不进入桌面应用；播放/拖拽仍执行真实前端代码。
(() => {
  let next = 0, fullscreen = false, maximized = false;
  const missingModels = new URLSearchParams(location.search).has('missingModels');
  let settings = { ask_language: false, source_lang: 'en', target_lang: '简体中文', inference_mode: 'hybrid' };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
    transformCallback(callback, once = false) {
      const id = ++next;
      window[`_${id}`] = value => { callback?.(value); if (once) delete window[`_${id}`]; };
      return id;
    },
    unregisterCallback(id) { delete window[`_${id}`]; },
    convertFileSrc(path) { return path; },
    async invoke(command, args) {
      if (command === 'plugin:window|is_maximized') return maximized;
      if (command === 'plugin:window|toggle_maximize') { maximized = !maximized; return; }
      if (command === 'toggle_fullscreen') { fullscreen = !fullscreen; return fullscreen; }
      if (command === 'get_settings') return { ...settings };
      if (command === 'set_settings') { settings = { ...args.settings }; return null; }
      if (command === 'get_inference_status') return missingModels
        ? { active_mode: 'hybrid', whisper: 'pending', translate: 'pending', plan: null, notes: ['浏览器测试无AI后端'] }
        : { active_mode: 'hybrid', whisper: 'cpu', translate: 'cpu', plan: null, notes: ['浏览器测试无AI后端'] };
      if (command === 'get_model_status') return [
        { rel: 'whisper-turbo/ggml-model.bin', display: '识别模型 Whisper large-v3-turbo (1.5G)', role: 'asr', missing: missingModels, downloading: false, done_bytes: missingModels ? 812277637 : 1624555275, total_bytes: 1624555275, error: '' },
        { rel: 'qwen3-4b-q4km.gguf', display: '翻译模型 Qwen3-4B (2.3G)', role: 'translate', missing: missingModels, downloading: false, done_bytes: missingModels ? 0 : 2497280736, total_bytes: 2497280736, error: '' },
      ];
      if (command === 'get_models_dir') return 'C:/SubPilot/models';
      if (command === 'open_models_dir') return null;
      if (command === 'diag_log' || command === 'preload_models') return null;
      if (command === 'get_playlist') return [];
      if (command === 'get_batch_status') return { running: false, total: 0, done: 0, failed: 0, files: [] };
      if (command === 'get_engine_status') return {};
      if (command === 'get_subtitle_at') return null;
      if (command === 'start_subtitle_engine') return '浏览器播放测试（Tauri/AI为空实现）';
      if (command === 'get_media_url') throw new Error('复现页请使用HTTP视频流');
      if (command === 'plugin:event|listen') return ++next;
      return null;
    },
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
})();
