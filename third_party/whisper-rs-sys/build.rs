#![allow(clippy::uninlined_format_args)]

extern crate bindgen;
extern crate semver;

use cmake::Config;
use std::env;
use std::fs::File;
use std::io::{BufRead, BufReader};
use std::path::PathBuf;

fn main() {
    let target = env::var("TARGET").unwrap();
    // Link C++ standard library
    if let Some(cpp_stdlib) = get_cpp_link_stdlib(&target) {
        println!("cargo:rustc-link-lib=dylib={}", cpp_stdlib);
    }
    // Link macOS Accelerate framework for matrix calculations
    if target.contains("apple") {
        println!("cargo:rustc-link-lib=framework=Accelerate");
        #[cfg(feature = "coreml")]
        {
            println!("cargo:rustc-link-lib=framework=Foundation");
            println!("cargo:rustc-link-lib=framework=CoreML");
        }
        #[cfg(feature = "metal")]
        {
            println!("cargo:rustc-link-lib=framework=Foundation");
            println!("cargo:rustc-link-lib=framework=Metal");
            println!("cargo:rustc-link-lib=framework=MetalKit");
        }
    }

    #[cfg(feature = "coreml")]
    println!("cargo:rustc-link-lib=static=whisper.coreml");

    #[cfg(feature = "openblas")]
    {
        if let Ok(openblas_path) = env::var("OPENBLAS_PATH") {
            println!(
                "cargo::rustc-link-search={}",
                PathBuf::from(openblas_path).join("lib").display()
            );
        }
        if cfg!(windows) {
            println!("cargo:rustc-link-lib=libopenblas");
        } else {
            println!("cargo:rustc-link-lib=openblas");
        }
    }
    #[cfg(feature = "cuda")]
    {
        println!("cargo:rustc-link-lib=cublas");
        println!("cargo:rustc-link-lib=cudart");
        println!("cargo:rustc-link-lib=cublasLt");
        println!("cargo:rustc-link-lib=cuda");
        cfg_if::cfg_if! {
            if #[cfg(target_os = "windows")] {
                let cuda_path = PathBuf::from(env::var("CUDA_PATH").unwrap()).join("lib/x64");
                println!("cargo:rustc-link-search={}", cuda_path.display());
            } else {
                println!("cargo:rustc-link-lib=culibos");
                println!("cargo:rustc-link-search=/usr/local/cuda/lib64");
                println!("cargo:rustc-link-search=/usr/local/cuda/lib64/stubs");
                println!("cargo:rustc-link-search=/opt/cuda/lib64");
                println!("cargo:rustc-link-search=/opt/cuda/lib64/stubs");
            }
        }
    }
    #[cfg(feature = "hipblas")]
    {
        println!("cargo:rustc-link-lib=hipblas");
        println!("cargo:rustc-link-lib=rocblas");
        println!("cargo:rustc-link-lib=amdhip64");

        cfg_if::cfg_if! {
            if #[cfg(target_os = "windows")] {
                panic!("Due to a problem with the last revision of the ROCm 5.7 library, it is not possible to compile the library for the windows environment.\nSee https://github.com/ggerganov/whisper.cpp/issues/2202 for more details.")
            } else {
                println!("cargo:rerun-if-env-changed=HIP_PATH");

                let hip_path = match env::var("HIP_PATH") {
                    Ok(path) =>PathBuf::from(path),
                    Err(_) => PathBuf::from("/opt/rocm"),
                };
                let hip_lib_path = hip_path.join("lib");

                println!("cargo:rustc-link-search={}",hip_lib_path.display());
            }
        }
    }

    #[cfg(feature = "openmp")]
    {
        if target.contains("gnu") {
            println!("cargo:rustc-link-lib=gomp");
        } else if target.contains("apple") {
            println!("cargo:rustc-link-lib=omp");
            println!("cargo:rustc-link-search=/opt/homebrew/opt/libomp/lib");
        }
    }

    println!("cargo:rerun-if-changed=wrapper.h");
    println!("cargo:rerun-if-changed=whisper.cpp");

    let out = PathBuf::from(env::var("OUT_DIR").unwrap());
    let whisper_root = out.join("whisper.cpp");

    {
        std::fs::create_dir_all(&whisper_root).unwrap();
        // Refresh patched native sources on incremental builds as well.
        let options = fs_extra::dir::CopyOptions::new().overwrite(true);
        fs_extra::dir::copy("./whisper.cpp", &out, &options).unwrap_or_else(|e| {
            panic!(
                "Failed to copy whisper sources into {}: {}",
                whisper_root.display(),
                e
            )
        });
    }

    if env::var("WHISPER_DONT_GENERATE_BINDINGS").is_ok() {
        let _: u64 = std::fs::copy("src/bindings.rs", out.join("bindings.rs"))
            .expect("Failed to copy bindings.rs");
    } else {
        // https://github.com/rust-lang/rust-bindgen/issues/2691
        // https://github.com/rust-lang/rust-bindgen/issues/3264
        // https://gitlab.freedesktop.org/gstreamer/gst-plugins-rs/-/issues/779
        let package_msrv = match option_env!("CARGO_PKG_RUST_VERSION") {
            Some(v) if !v.is_empty() => {
                let v = semver::Version::parse(v).expect("Invalid CARGO_PKG_RUST_VERSION");
                bindgen::RustTarget::stable(v.minor, v.patch)
            }
            // as_chunks in utilities.rs requires 1.88+
            _ => bindgen::RustTarget::stable(88, 0),
        }
        .map_err(|v| v.to_string())
        .unwrap();

        let mut bindings = bindgen::Builder::default()
            .rust_edition(bindgen::RustEdition::Edition2021)
            .rust_target(package_msrv)
            .header("wrapper.h");

        #[cfg(feature = "metal")]
        {
            bindings = bindings.header("whisper.cpp/ggml/include/ggml-metal.h");
        }
        #[cfg(feature = "vulkan")]
        {
            bindings = bindings
                .header("whisper.cpp/ggml/include/ggml-vulkan.h")
                .clang_arg("-DGGML_USE_VULKAN=1");
        }

        let bindings = bindings
            .clang_arg("-I./whisper.cpp/")
            .clang_arg("-I./whisper.cpp/include")
            .clang_arg("-I./whisper.cpp/ggml/include")
            .parse_callbacks(Box::new(bindgen::CargoCallbacks::new()))
            .generate();

        match bindings {
            Ok(b) => {
                let out_path = PathBuf::from(env::var("OUT_DIR").unwrap());
                let txt = b.to_string();
                // SubPilot 补丁: C 侧已把 ggml_*/gguf_* 改名为 wsp_ 前缀,
                // Rust 绑定同步替换保持一致
                let txt = txt.replace("ggml_", "wsp_ggml_").replace("gguf_", "wsp_gguf_");
                std::fs::write(out_path.join("bindings.rs"), txt)
                    .expect("Couldn't write bindings!");
            }
            Err(e) => {
                println!("cargo:warning=Unable to generate bindings: {}", e);
                println!("cargo:warning=Using bundled bindings.rs, which may be out of date");
                // copy src/bindings.rs to OUT_DIR
                let bundled = std::fs::read_to_string("src/bindings.rs")
                    .expect("Unable to read bundled bindings.rs");
                let bundled = bundled
                    .replace("ggml_", "wsp_ggml_")
                    .replace("gguf_", "wsp_gguf_");
                std::fs::write(out.join("bindings.rs"), bundled)
                    .expect("Unable to write bindings.rs");
            }
        }
    };

    // stop if we're on docs.rs
    if env::var("DOCS_RS").is_ok() {
        return;
    }

    let mut config = Config::new(&whisper_root);

    // ==== SubPilot 补丁: ggml 符号隔离 ====
    // 同进程还有 llama-cpp-2 内嵌的另一份 ggml(更新版本)。静态链接时两份 ggml 符号
    // 互串(链接器只保留一份), whisper.cpp 运行在 ABI 不匹配的 ggml 上会在 Android
    // 崩溃(C++异常穿透FFI), 桌面 CUDA 版则触发 flash-attn 断言卡死。这里给本侧所有
    // ggml/gguf 符号加 wsp_ 前缀, 实现完全隔离。
    // CUDA 构建时 .cu/.cuh(ggml-cuda 后端)也必须改名, 否则该后端符号仍与 llama 侧互串;
    // nvcc 的 -include 属预处理选项, 对 host/device 两个编译趟同时生效。
    let sym_defile: PathBuf;
    {
        use std::collections::BTreeSet;
        let mut syms: BTreeSet<String> = BTreeSet::new();
        // 整棵树扫源码: 覆盖 ggml/include + ggml/src(内部声明/.cu/.cuh) + src
        let header_dirs = [whisper_root.clone()];
        // 词法兜底家族: ggml 内部还有不带 ggml_ 前缀的全局符号 (量化函数/CUDA 内核
        // 模板) 与 llama.cpp 同名互撞。Linux 有 objcopy 兜底层精确处理; Windows
        // (MSVC) 无 objcopy, 全靠这里编译期改名。清单来自两侧 .a 符号交集实测
        // (std::/CUB 弱实例可正常合并, 不列)。
        const EXTRA_PREFIXES: &[&str] = &["quantize_", "dequantize_"];
        const EXTRA_NAMES: &[&str] = &[
            "conv2d_dw_kernel",
            "divide_by_count",
            "iq2xs_free_impl",
            "iq2xs_init_impl",
            "iq3xs_free_impl",
            "iq3xs_init_impl",
            "ssm_scan_f32",
            "sum_rows_f32_cuda",
        ];
        fn want_token(tok: &str) -> bool {
            (tok.starts_with("ggml_") || tok.starts_with("gguf_") || EXTRA_PREFIXES.iter().any(|p| tok.starts_with(p)))
                && tok.len() > 6
                || EXTRA_NAMES.contains(&tok)
        }
        fn walk(p: &std::path::Path, syms: &mut BTreeSet<String>) {
            if let Ok(rd) = std::fs::read_dir(p) {
                for e in rd.flatten() {
                    let path = e.path();
                    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
                    if path.is_dir() {
                        walk(&path, syms);
                    } else if name.ends_with(".h")
                        || name.ends_with(".c")
                        || name.ends_with(".cpp")
                        || name.ends_with(".hpp")
                        || name.ends_with(".cu")
                        || name.ends_with(".cuh")
                    {
                        if let Ok(txt) = std::fs::read_to_string(&path) {
                            for tok in txt.split(|c: char| !(c.is_alphanumeric() || c == '_')) {
                                if want_token(tok) {
                                    syms.insert(tok.to_string());
                                }
                            }
                        }
                    }
                }
            }
        }
        for d in &header_dirs {
            walk(d, &mut syms);
        }
        // 生成重定义头文件 (3000+ 个 -D 会超系统命令行长度限制, 改用单文件 -include)
        let defile = std::env::var("OUT_DIR").unwrap_or_else(|_| "/tmp".into());
        let defile = std::path::Path::new(&defile).join("wsp_symols.h");
        let mut defcontent = String::from("// SubPilot 自动生成: ggml 符号隔离重定义\n");
        for s in &syms {
            defcontent.push_str(&format!("#define {} wsp_{}\n", s, s));
        }
        defcontent.push_str("#define ggml wsp_ns_ggml\n");
        std::fs::write(&defile, &defcontent)
            .expect("写入符号重定义头文件失败");
        let defile_str = defile.to_str().expect("路径编码失败");
        // MSVC 的 cl 不认 -include, 用 /FI; gcc/clang/nvcc 走 -include
        let pre = if target.contains("msvc") {
            format!("/FI{}", defile_str)
        } else {
            format!("-include {}", defile_str)
        };
        config.cflag(pre.clone());
        config.cxxflag(pre.clone());
        // 符号隔离的定位分类依赖 DWARF; Release 默认不带调试信息, 这里统一补上
        if !target.contains("msvc") {
            config.cflag("-g");
            config.cxxflag("-g");
        }
        println!(
            "cargo:warning=whisper ggml 符号隔离: {} 个符号 + 命名空间 (via {})",
            syms.len(),
            defile_str
        );
        sym_defile = defile;
    }
    // ==== SubPilot 补丁结束 ====

    config
        .profile("Release")
        .define("BUILD_SHARED_LIBS", "OFF")
        .define("WHISPER_ALL_WARNINGS", "OFF")
        .define("WHISPER_ALL_WARNINGS_3RD_PARTY", "OFF")
        .define("WHISPER_BUILD_TESTS", "OFF")
        .define("WHISPER_BUILD_EXAMPLES", "OFF")
        .very_verbose(true)
        .pic(true);

    if cfg!(target_os = "windows") {
        config.cxxflag("/utf-8");
        println!("cargo:rustc-link-lib=advapi32");
    }

    if cfg!(feature = "coreml") {
        config.define("WHISPER_COREML", "ON");
        config.define("WHISPER_COREML_ALLOW_FALLBACK", "1");
    }

    if cfg!(feature = "cuda") {
        config.define("GGML_CUDA", "ON");
        config.define("CMAKE_POSITION_INDEPENDENT_CODE", "ON");
        // 符号隔离头同时注入 nvcc (-include=--pre-include, host/device 趟都生效),
        // 否则 ggml-cuda 后端的 .cu 符号会漏改名, 仍与 llama 侧互串。
        // 宿主 -g 保留: objcopy 分类层 nm -l 依赖宿主 DWARF 定位符号定义来源
        // (最终产物由 [profile.release] strip 剥离, 不进包)。
        // 发版瘦身: -lineinfo 是设备端行号表 (rc1 .nv_fatbin 曾达 1GB 的元凶
        // 之一) 已去除; CMAKE_CUDA_ARCHITECTURES 显式钉死 — ggml 默认列表 +
        // 无架构 nvcc 默认值 (sm_52) 混入曾致多套重复编译。
        // 体积实测随 SASS 架构数线性增长 (每架构 ~100-350MB): 只编 89-real
        // 一个 SASS (RTX 40xx 原生), 61/75/80/90 出 PTX 供旧卡 (含 30xx 走
        // 80v JIT, 一次性有缓存) 与新卡 JIT。
        config.define(
            "CMAKE_CUDA_ARCHITECTURES",
            "61-virtual;75-virtual;80-virtual;89-real;90-virtual",
        );
        config.define(
            "CMAKE_CUDA_FLAGS",
            format!("-Xcompiler=-fPIC,-g -include {}", sym_defile.display()),
        );
    }

    if cfg!(feature = "hipblas") {
        config.define("GGML_HIP", "ON");
        config.define("CMAKE_C_COMPILER", "hipcc");
        config.define("CMAKE_CXX_COMPILER", "hipcc");
        println!("cargo:rerun-if-env-changed=AMDGPU_TARGETS");
        if let Ok(gpu_targets) = env::var("AMDGPU_TARGETS") {
            config.define("AMDGPU_TARGETS", gpu_targets);
        }
    }

    if cfg!(feature = "vulkan") {
        config.define("GGML_VULKAN", "ON");
        if cfg!(windows) {
            println!("cargo:rerun-if-env-changed=VULKAN_SDK");
            println!("cargo:rustc-link-lib=vulkan-1");
            let vulkan_path = match env::var("VULKAN_SDK") {
                Ok(path) => PathBuf::from(path),
                Err(_) => panic!(
                    "Please install Vulkan SDK and ensure that VULKAN_SDK env variable is set"
                ),
            };
            let vulkan_lib_path = vulkan_path.join("Lib");
            println!("cargo:rustc-link-search={}", vulkan_lib_path.display());
        } else if cfg!(target_os = "macos") {
            println!("cargo:rerun-if-env-changed=VULKAN_SDK");
            println!("cargo:rustc-link-lib=vulkan");
            let vulkan_path = match env::var("VULKAN_SDK") {
                Ok(path) => PathBuf::from(path),
                Err(_) => panic!(
                    "Please install Vulkan SDK and ensure that VULKAN_SDK env variable is set"
                ),
            };
            let vulkan_lib_path = vulkan_path.join("lib");
            println!("cargo:rustc-link-search={}", vulkan_lib_path.display());
        } else {
            println!("cargo:rustc-link-lib=vulkan");
        }
    }

    if cfg!(feature = "openblas") {
        config.define("GGML_BLAS", "ON");
        config.define("GGML_BLAS_VENDOR", "OpenBLAS");
        if env::var("BLAS_INCLUDE_DIRS").is_err() {
            panic!("BLAS_INCLUDE_DIRS environment variable must be set when using OpenBLAS");
        }
        config.define("BLAS_INCLUDE_DIRS", env::var("BLAS_INCLUDE_DIRS").unwrap());
        println!("cargo:rerun-if-env-changed=BLAS_INCLUDE_DIRS");
    }

    if cfg!(feature = "metal") {
        config.define("GGML_METAL", "ON");
        config.define("GGML_METAL_NDEBUG", "ON");
        config.define("GGML_METAL_EMBED_LIBRARY", "ON");
    } else {
        // Metal is enabled by default, so we need to explicitly disable it
        config.define("GGML_METAL", "OFF");
    }

    if cfg!(debug_assertions) || cfg!(feature = "force-debug") {
        // debug builds are too slow to even remotely be usable,
        // so we build with optimizations even in debug mode
        config.define("CMAKE_BUILD_TYPE", "RelWithDebInfo");
        config.cxxflag("-DWHISPER_DEBUG");
    } else {
        // we're in release mode, explicitly set to release mode
        // see also https://codeberg.org/tazz4843/whisper-rs/issues/226
        config.define("CMAKE_BUILD_TYPE", "Release");
    }

    // Allow passing any WHISPER or CMAKE compile flags
    for (key, value) in env::vars() {
        let is_whisper_flag =
            key.starts_with("WHISPER_") && key != "WHISPER_DONT_GENERATE_BINDINGS";
        let is_ggml_flag = key.starts_with("GGML_");
        let is_cmake_flag = key.starts_with("CMAKE_");
        if is_whisper_flag || is_ggml_flag || is_cmake_flag {
            config.define(&key, &value);
        }
    }

    if cfg!(not(feature = "openmp")) {
        config.define("GGML_OPENMP", "OFF");
    }

    if cfg!(feature = "intel-sycl") {
        config.define("BUILD_SHARED_LIBS", "ON");
        config.define("GGML_SYCL", "ON");
        config.define("GGML_SYCL_TARGET", "INTEL");
        config.define("CMAKE_C_COMPILER", "icx");
        config.define("CMAKE_CXX_COMPILER", "icpx");
    }

    let destination = config.build();

    // ==== SubPilot 补丁: 链接期符号隔离兜底 (objcopy, 仅 Linux) ====
    // 源码级 -include 改名覆盖 ggml_/gguf_ 前缀与词法兜底家族; 仍可能有漏网
    // (CUDA 模板实例化内核、CUB 头库实例)。编译完成后用 objcopy 机械兜底。
    // Windows(MSVC) 没有 objcopy/nm, 跳过本层 — 依赖词法清单 + /FORCE:MULTIPLE。
    if target.contains("windows") {
        println!("cargo:warning=whisper objcopy 兜底跳过 (MSVC 无 binutils), 依赖词法改名清单");
    } else {
        // 收集 build 产物里的全部静态库 (out/build 与 out/lib 两处都处理)
        let mut libs: Vec<PathBuf> = Vec::new();
        for root in [destination.as_path(), out.join("lib").as_path()] {
            collect_archives(root, &mut libs);
        }
        libs.sort();
        libs.dedup();

        // 改名判定不依赖库名清单: 用 DWARF 行号定位每个全局符号的"定义来源"。
        // - 定义在 whisper.cpp 源码树内 → 本侧符号, 必须隔离改名;
        // - 定义在系统/工具链头文件 (std::/CUB 模板弱实例等) → 进程级共享设施,
        //   保留原名 (两侧同名弱定义合并是正常链接语义; 改名会把只在本侧发射
        //   弱定义的实例变成孤儿, 另一侧的 PLT 引用解析为 NULL → 静态初始化段错误)。
        let toolchain_sym = |name: &str| -> bool {
            name.starts_with("whisper") // 对外 API (Rust 绑定引用)
                || name.starts_with("wsp_") // 已改名
                || name.starts_with("__") // 编译器/CUDA 运行库内部符号
                || name.starts_with("_GLOBAL__") // 静态初始化器 (名字天然唯一)
                || name.starts_with("DW.ref.") // gcc 生成的 DWARF 引用符号
        };

        let in_whisper_tree = |loc: &Option<String>| -> bool {
            match loc {
                Some(l) => l.contains("/whisper.cpp/"),
                None => false, // 无定位信息 → 不改名, 依赖严格链接兜底报错
            }
        };

        // 第一遍: 收集"定义在 whisper.cpp 树内"的符号 → 统一改名集
        let mut rename_set: std::collections::BTreeSet<String> = std::collections::BTreeSet::new();
        let mut no_loc: Vec<String> = Vec::new();
        for lib in &libs {
            for (s, loc) in defined_globals_with_loc(lib) {
                if toolchain_sym(&s) {
                    continue;
                }
                if in_whisper_tree(&loc) {
                    rename_set.insert(s);
                } else if loc.is_none() {
                    no_loc.push(s);
                }
            }
        }
        if !no_loc.is_empty() {
            println!(
                "cargo:warning=whisper 符号隔离: {} 个符号无调试定位, 未改名(严格链接兜底): {}",
                no_loc.len(),
                no_loc.iter().take(5).cloned().collect::<Vec<_>>().join(", ")
            );
        }

        // 第二遍: 每个库里, 定义符号与"指向改名集内符号的未定义引用"一起重命名。
        // 只改引用内部符号的未定义项 — libc/libstdc++/cuda 运行库等外部符号不动。
        // 漏改未定义引用的话, 链接时会静默绑到 llama.cpp 侧同名实现 (ABI 不匹配)。
        let mut rewrites: Vec<String> = Vec::new();
        let mut audited: Vec<String> = Vec::new();
        for lib in &libs {
            let mut pairs: std::collections::BTreeSet<String> = std::collections::BTreeSet::new();
            for (s, loc) in defined_globals_with_loc(lib) {
                if toolchain_sym(&s) {
                    continue;
                }
                if in_whisper_tree(&loc) || rename_set.contains(&s) {
                    pairs.insert(format!("{} wsp_{}", s, s));
                }
            }
            for s in undefined_refs(lib) {
                if rename_set.contains(&s) {
                    pairs.insert(format!("{} wsp_{}", s, s));
                }
            }
            if pairs.is_empty() {
                continue;
            }
            let mapfile = out.join("wsp_redefine.txt");
            let content = pairs.iter().map(|s| s.as_str()).collect::<Vec<_>>().join("\n");
            std::fs::write(&mapfile, content + "\n")
                .expect("写入 objcopy 重命名表失败");
            let st = std::process::Command::new("objcopy")
                .arg(format!("--redefine-syms={}", mapfile.display()))
                .arg(lib)
                .status()
                .expect("无法启动 objcopy (需要 binutils)");
            if !st.success() {
                panic!("objcopy 重命名符号失败: {}", lib.display());
            }
            rewrites.push(format!("{}: {} 个符号", lib.file_name().unwrap().to_string_lossy(), pairs.len()));
            // 复核: 改名集内的符号不允许残留旧名
            for s in undefined_refs(lib) {
                if rename_set.contains(&s) {
                    audited.push(format!("{}: {}", lib.display(), s));
                }
            }
        }
        if !audited.is_empty() {
            panic!(
                "ggml 符号隔离不完整, 残留全局符号:\n  {}",
                audited.iter().take(20).cloned().collect::<Vec<_>>().join("\n  ")
            );
        }
        println!(
            "cargo:warning=whisper objcopy 符号隔离完成: {}",
            rewrites.join(", ")
        );
    }
    // ==== SubPilot 补丁结束 ====

    add_link_search_path(&out.join("build")).unwrap();

    println!("cargo:rustc-link-search=native={}", destination.display());
    if cfg!(feature = "intel-sycl") {
        println!("cargo:rustc-link-lib=whisper");
        println!("cargo:rustc-link-lib=ggml");
        println!("cargo:rustc-link-lib=ggml-base");
        println!("cargo:rustc-link-lib=ggml-cpu");
    } else {
        println!("cargo:rustc-link-lib=static=whisper");
        println!("cargo:rustc-link-lib=static=ggml");
        println!("cargo:rustc-link-lib=static=ggml-base");
        println!("cargo:rustc-link-lib=static=ggml-cpu");
    }
    if cfg!(target_os = "macos") || cfg!(feature = "openblas") {
        println!("cargo:rustc-link-lib=static=ggml-blas");
    }
    if cfg!(feature = "vulkan") {
        if cfg!(feature = "intel-sycl") {
            println!("cargo:rustc-link-lib=ggml-vulkan");
        } else {
            println!("cargo:rustc-link-lib=static=ggml-vulkan");
        }
    }

    if cfg!(feature = "hipblas") {
        println!("cargo:rustc-link-lib=static=ggml-hip");
    }

    if cfg!(feature = "metal") {
        println!("cargo:rustc-link-lib=static=ggml-metal");
    }

    if cfg!(feature = "cuda") {
        println!("cargo:rustc-link-lib=static=ggml-cuda");
    }

    if cfg!(feature = "openblas") {
        println!("cargo:rustc-link-lib=static=ggml-blas");
    }

    if cfg!(feature = "intel-sycl") {
        println!("cargo:rustc-link-lib=ggml-sycl");
    }

    println!(
        "cargo:WHISPER_CPP_VERSION={}",
        get_whisper_cpp_version(&whisper_root)
            .expect("Failed to read whisper.cpp CMake config")
            .expect("Could not find whisper.cpp version declaration"),
    );

    // for whatever reason this file is generated during build and triggers cargo complaining
    _ = std::fs::remove_file("bindings/javascript/package.json");
}

// ==== SubPilot 补丁: objcopy 符号隔离辅助 ====

/// 递归收集目录下的静态库 (.a)
fn collect_archives(p: &std::path::Path, out: &mut Vec<PathBuf>) {
    if let Ok(rd) = std::fs::read_dir(p) {
        for e in rd.flatten() {
            let path = e.path();
            if path.is_dir() {
                collect_archives(&path, out);
            } else if path.extension().and_then(|e| e.to_str()) == Some("a") {
                out.push(path);
            }
        }
    }
}

/// nm 列出静态库中定义的全局符号及其 DWARF 定义位置 (需 -g 编译):
// 返回 (符号名, 定位 "路径:行号"); 无定位信息的符号返回 None
fn defined_globals_with_loc(lib: &std::path::Path) -> Vec<(String, Option<String>)> {
    nm_lines(lib, &["-l", "--defined-only"])
        .into_iter()
        .filter_map(|f| {
            // 已定义行: "addr T name" 或 "addr T name\t/path/file.c:123"
            let addr = f.first()?;
            let ty = f.get(1)?;
            let name = f.get(2)?;
            let is_addr = addr.len() >= 4 && addr.chars().all(|c| c.is_ascii_hexdigit());
            let global = matches!(ty.as_str(), "T" | "D" | "B" | "R" | "W" | "V");
            if is_addr && global {
                Some(((*name).clone(), f.get(3).cloned()))
            } else {
                None
            }
        })
        .collect()
}

/// nm 列出静态库中的未定义引用 (U)
fn undefined_refs(lib: &std::path::Path) -> Vec<String> {
    nm_lines(lib, &["--undefined-only"])
        .into_iter()
        .filter_map(|f| match f.as_slice() {
            [u, name] if *u == "U" => Some((*name).clone()),
            _ => None,
        })
        .collect()
}

fn nm_lines(lib: &std::path::Path, args: &[&str]) -> Vec<Vec<String>> {
    let out = std::process::Command::new("nm")
        .args(args)
        .arg(lib)
        .output()
        .unwrap_or_else(|e| panic!("无法运行 nm ({lib:?}): {e}"));
    if !out.status.success() {
        panic!(
            "nm 失败: {} {}",
            lib.display(),
            String::from_utf8_lossy(&out.stderr)
        );
    }
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .map(|l| l.split_whitespace().map(|s| s.to_string()).collect())
        .collect()
}

// From https://github.com/alexcrichton/cc-rs/blob/fba7feded71ee4f63cfe885673ead6d7b4f2f454/src/lib.rs#L2462
fn get_cpp_link_stdlib(target: &str) -> Option<&'static str> {
    if target.contains("msvc") {
        None
    } else if target.contains("apple") || target.contains("freebsd") || target.contains("openbsd") {
        Some("c++")
    } else if target.contains("android") {
        Some("c++_shared")
    } else {
        Some("stdc++")
    }
}

fn add_link_search_path(dir: &std::path::Path) -> std::io::Result<()> {
    if dir.is_dir() {
        println!("cargo:rustc-link-search={}", dir.display());
        for entry in std::fs::read_dir(dir)? {
            add_link_search_path(&entry?.path())?;
        }
    }
    Ok(())
}

fn get_whisper_cpp_version(whisper_root: &std::path::Path) -> std::io::Result<Option<String>> {
    let cmake_lists = BufReader::new(File::open(whisper_root.join("CMakeLists.txt"))?);

    for line in cmake_lists.lines() {
        let line = line?;

        if let Some(suffix) = line.strip_prefix(r#"project("whisper.cpp" VERSION "#) {
            let whisper_cpp_version = suffix.trim_end_matches(')');
            return Ok(Some(whisper_cpp_version.into()));
        }
    }

    Ok(None)
}
