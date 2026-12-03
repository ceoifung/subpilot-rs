import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// 回归：播放列表入口收敛为播放器右侧的悬浮箭头。
// 顶栏「列表」按钮已移除，避免出现两个入口各写一套状态翻转逻辑。
const topbar = fs.readFileSync(new URL('../src/components/TopBar.vue', import.meta.url), 'utf8');
const toggle = fs.readFileSync(new URL('../src/components/PlaylistToggle.vue', import.meta.url), 'utf8');
const app = fs.readFileSync(new URL('../src/App.vue', import.meta.url), 'utf8');
const store = fs.readFileSync(new URL('../src/composables/usePlaylist.ts', import.meta.url), 'utf8');
const mainSource = fs.readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');

test('顶栏不再保留播放列表按钮', () => {
  assert.ok(!topbar.includes('id="btnPlaylist"'), 'TopBar.vue 仍存在 btnPlaylist 按钮');
  assert.ok(!topbar.includes('topbarActions.togglePlaylist'), 'TopBar.vue 仍在调用 togglePlaylist');
});

test('侧边箭头渲染在视频区内，并绑定统一入口', () => {
  assert.ok(app.includes('<PlaylistToggle'), 'App.vue stage-row 未渲染 PlaylistToggle');
  assert.ok(toggle.includes('togglePlaylistPanel'), 'PlaylistToggle.vue 未使用 togglePlaylistPanel');
  assert.ok(toggle.includes('aria-expanded'), '箭头缺少 aria-expanded 状态');
  assert.ok(toggle.includes('aria-controls="playlistPanel"'), '箭头缺少 aria-controls 关联');
});

test('播放列表状态翻转只有一处实现', () => {
  assert.ok(store.includes('export function togglePlaylistPanel'), '缺少统一入口 togglePlaylistPanel');
  // 除统一入口外，不应再出现直接取反 open 的写法，否则两处翻转会互相抵消。
  const flips = [...mainSource.matchAll(/playlistState\.open\s*=\s*!/g)];
  assert.equal(flips.length, 0, `main.js 仍有 ${flips.length} 处直接翻转 playlistState.open`);
});

test('箭头与播放状态解耦：有记录即可见，展开时旋转', () => {
  const css = fs.readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
  // 显示条件由「是否有播放记录」决定，不再依赖 hasVideo（暂停/播完仍能打开列表）。
  assert.ok(toggle.includes('count.value > 0 || playlistState.open'), '可见条件未改为「有记录或已展开」');
  assert.ok(!toggle.includes('!playerView.hasVideo'), '箭头仍依赖 hasVideo，暂停/播完后会消失');
  assert.ok(
    css.includes('.playlist-toggle[aria-expanded="true"] .playlist-toggle-chevron'),
    '缺少展开旋转规则',
  );
});

test('箭头配色跟随皮肤主题', () => {
  const css = fs.readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
  assert.ok(css.includes('border: 1px solid var(--accent-soft)'), '箭头描边未使用主题强调色');
  assert.ok(css.includes('box-shadow: -4px 0 18px -6px var(--accent-soft)'), '箭头光晕未使用主题强调色');
  // 三套亮色皮肤需要实色底，否则在亮背景上看不见
  for (const theme of ['light', 'paper', 'sakura']) {
    assert.ok(
      css.includes(`:root[data-theme="${theme}"] .playlist-toggle`),
      `${theme} 皮肤缺少箭头适配`,
    );
  }
});

test('箭头悬浮于播放器右缘，不占播放器布局宽度', () => {
  const css = fs.readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
  assert.ok(app.includes("'playlist-open': playlistState.open"), 'stage-row 未绑定播放列表展开状态');
  assert.match(css, /\.stage-row\s*\{[^}]*position:\s*relative/s);
  assert.match(css, /\.playlist-toggle\s*\{[^}]*position:\s*absolute/s);
  assert.match(css, /\.stage-row\.playlist-open \.playlist-toggle\s*\{\s*right:\s*var\(--playlist-panel-width\)/);
  assert.match(css, /--playlist-panel-width:\s*200px/);
});
