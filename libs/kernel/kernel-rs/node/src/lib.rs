//! Native Node addon (N-API) build of the kernel. Same entry point as the WASM build.

use napi_derive::napi;

#[napi]
pub fn calculate(op: String, input: String) -> String {
    ew_kernel_core::calculate(&op, &input)
}

#[napi]
pub fn abi_version() -> u32 {
    ew_kernel_core::ABI_VERSION
}
