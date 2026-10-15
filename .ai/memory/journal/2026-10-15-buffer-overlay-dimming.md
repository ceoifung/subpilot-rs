# seek同画面暗闪两次：全屏缓冲遮罩

- date: 2026-10-15（Asia/Shanghai）
- intent: 用户反馈首轮播放器修复后仍闪两次，怀疑WSL；进一步明确现象为“同一画面变暗再变亮，像闪了两次”。继续遵守只后台测试、不启动界面。
- files: src/style.css：video-loading由inset:0全屏55%黑遮罩改为右下角局部提示；spinner由42px缩为20px，保留z-index:8及pointer-events:none。未修改播放控制器、Rust或启动脚本。
- data: 当前main.js的seeking/waiting/stalled显示提示，seeked/playing隐藏；原全屏背景rgba(0,0,0,0.55)直接改变视频亮度。
- validation: /tmp/subpilot-loading-repro.cjs提取实际main.js缓冲事件处理器，在VM模拟seeking→seeked→waiting→playing；只有一次seek，得到show300ms/hide350ms/show660ms/hide750ms，两轮遮罩符合用户暗亮描述。改前Full-frame dimming CSS=true，改后相同时序为false；npm run build及git diff --check通过。
- pitfalls: 上轮只移除video visibility切换，却保留全屏缓冲黑遮罩；仅测试控制器帧/seek次数未覆盖提示层，导致仍可发生两次整幅亮度变化。不能把用户“闪烁”一概解释为新旧帧交替，也不能直接归因WSL。
- scope: 解决已确认的全屏缓冲层暗亮效果。实际用户事件时间与WebKit合成输出未采集，后台模拟不等于应用逐帧验收；冻结帧色彩/底层旧帧问题不在此次CSS修复的证明范围。
- follow-ups: 用户自行在桌面程序验证，若仍闪再按实际亮度/回跳类型采集证据；禁止自动启动界面。

distilled: 2026-10-15
