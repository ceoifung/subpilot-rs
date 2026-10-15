// 直接调用应用翻译引擎，核对实际设备日志；不启动Tauri或网页。
#![allow(dead_code)]
#[path = "../src/paths.rs"]
mod paths;
#[path = "../src/translate.rs"]
mod translate;

fn main() {
    let path = translate::TranslateEngine::find_model().expect("找不到翻译模型");
    let engine = translate::TranslateEngine::new(&path).expect("加载翻译模型失败");
    println!("DEVICE_CHECK_LOAD_OK");
    if std::env::args().any(|arg| arg == "--translate") {
        let result = engine.translate_batch(&[(1, "The End.".into())], &[], "简体中文", None)
            .expect("翻译失败");
        assert!(result.iter().any(|r| !r.zh.trim().is_empty()), "翻译结果为空");
        println!("DEVICE_CHECK_TRANSLATE_OK: {:?}", result);
    }
}
