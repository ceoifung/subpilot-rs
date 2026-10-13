fn main() {
    // Tauri's Gradle build overrides target rustflags. Emit the Android linker
    // option on the application itself so both CLI and Gradle keep it.
    // Whisper and Llama each embed ggml; runtime compatibility needs device tests.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("android") {
        println!("cargo:rustc-link-arg=-Wl,--allow-multiple-definition");
    }
    tauri_build::build();
}
