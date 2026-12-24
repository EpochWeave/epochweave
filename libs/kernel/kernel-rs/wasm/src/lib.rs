//! WebAssembly build of the logic engine. Plain C ABI, no JS glue generator, so the same .wasm loads in
//! Node, browsers and React Native (via a WASM runtime) with a few lines of host code.
//!
//! Host protocol:
//! 1. `ptr = ew_alloc(len)`, write UTF-8 bytes of the op name and the JSON input.
//! 2. `packed = ew_calculate(op_ptr, op_len, in_ptr, in_len)`; result ptr = packed >> 32, len = packed & 0xffffffff.
//! 3. Read the result, then `ew_free(ptr, len)` for every buffer.

use std::alloc::{alloc, dealloc, Layout};

#[no_mangle]
pub extern "C" fn ew_alloc(len: usize) -> *mut u8 {
    if len == 0 {
        return std::ptr::NonNull::<u8>::dangling().as_ptr();
    }
    match Layout::from_size_align(len, 1) {
        // SAFETY: layout has non-zero size.
        Ok(layout) => unsafe { alloc(layout) },
        Err(_) => std::ptr::null_mut(),
    }
}

/// # Safety
/// `ptr` must come from `ew_alloc(len)` and not be freed twice.
#[no_mangle]
pub unsafe extern "C" fn ew_free(ptr: *mut u8, len: usize) {
    if len == 0 || ptr.is_null() {
        return;
    }
    if let Ok(layout) = Layout::from_size_align(len, 1) {
        dealloc(ptr, layout);
    }
}

/// # Safety
/// Pointers must reference `len` readable bytes allocated by `ew_alloc`.
#[no_mangle]
pub unsafe extern "C" fn ew_calculate(op_ptr: *const u8, op_len: usize, in_ptr: *const u8, in_len: usize) -> u64 {
    let op = std::str::from_utf8(std::slice::from_raw_parts(op_ptr, op_len)).unwrap_or("");
    let input = std::str::from_utf8(std::slice::from_raw_parts(in_ptr, in_len)).unwrap_or("");
    let out = ew_kernel_core::calculate(op, input).into_bytes();
    let len = out.len();
    let ptr = ew_alloc(len);
    if ptr.is_null() {
        return 0;
    }
    std::ptr::copy_nonoverlapping(out.as_ptr(), ptr, len);
    ((ptr as u64) << 32) | (len as u64)
}
