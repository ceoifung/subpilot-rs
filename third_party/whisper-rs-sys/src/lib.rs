#![allow(non_upper_case_globals)]
#![allow(non_camel_case_types)]
#![allow(non_snake_case)]

// SubPilot 补丁: 上层 whisper-rs 引用原名 ggml_*, 而 bindings 已改为 wsp_ 前缀, 这里补别名
#[allow(non_camel_case_types)]
pub use crate::wsp_ggml_log_level as ggml_log_level;
#[allow(non_camel_case_types)]
pub use crate::wsp_ggml_log_callback as ggml_log_callback;
#[allow(non_upper_case_globals)]
pub use crate::wsp_ggml_log_level_GGML_LOG_LEVEL_NONE as ggml_log_level_GGML_LOG_LEVEL_NONE;
#[allow(non_upper_case_globals)]
pub use crate::wsp_ggml_log_level_GGML_LOG_LEVEL_INFO as ggml_log_level_GGML_LOG_LEVEL_INFO;
#[allow(non_upper_case_globals)]
pub use crate::wsp_ggml_log_level_GGML_LOG_LEVEL_WARN as ggml_log_level_GGML_LOG_LEVEL_WARN;
#[allow(non_upper_case_globals)]
pub use crate::wsp_ggml_log_level_GGML_LOG_LEVEL_ERROR as ggml_log_level_GGML_LOG_LEVEL_ERROR;
#[allow(non_upper_case_globals)]
pub use crate::wsp_ggml_log_level_GGML_LOG_LEVEL_CONT as ggml_log_level_GGML_LOG_LEVEL_CONT;
#[allow(non_upper_case_globals)]
pub use crate::wsp_ggml_log_level_GGML_LOG_LEVEL_DEBUG as ggml_log_level_GGML_LOG_LEVEL_DEBUG;
#[allow(non_camel_case_types)]
pub use crate::wsp_ggml_abort_callback as ggml_abort_callback;
#[allow(non_camel_case_types)]
pub use crate::wsp_ggml_cpu_has_avx as ggml_cpu_has_avx;
#[allow(non_camel_case_types)]
pub use crate::wsp_ggml_cpu_has_avx2 as ggml_cpu_has_avx2;
#[allow(non_camel_case_types)]
pub use crate::wsp_ggml_cpu_has_f16c as ggml_cpu_has_f16c;
#[allow(non_camel_case_types)]
pub use crate::wsp_ggml_cpu_has_fma as ggml_cpu_has_fma;
#[allow(non_snake_case)]
pub use crate::wsp_ggml_log_set as ggml_log_set;




include!(concat!(env!("OUT_DIR"), "/bindings.rs"));
