import wabtInit from 'wabt';

const wabt = await wabtInit();

/** Assemble WebAssembly text (test plugins are written by hand, so no toolchain is needed). */
export function wat(source: string): Uint8Array {
  const m = wabt.parseWat('plugin.wat', source, { threads: true, memory64: true });
  try {
    return new Uint8Array(m.toBinary({}).buffer);
  } finally {
    m.destroy();
  }
}

/** Extism kernel imports the test plugins use. */
export const KERNEL = `
  (import "extism:host/env" "input_length" (func $input_length (result i64)))
  (import "extism:host/env" "input_load_u8" (func $input_load_u8 (param i64) (result i32)))
  (import "extism:host/env" "alloc" (func $alloc (param i64) (result i64)))
  (import "extism:host/env" "store_u8" (func $store_u8 (param i64 i32)))
  (import "extism:host/env" "length" (func $length (param i64) (result i64)))
  (import "extism:host/env" "output_set" (func $output_set (param i64 i64)))`;

/** Copies the call input into kernel memory and returns its offset. */
export const COPY_INPUT = `
  (func $copy_input (result i64) (local $n i64) (local $o i64) (local $i i64)
    (local.set $n (call $input_length)) (local.set $o (call $alloc (local.get $n)))
    (block $b (loop $l (br_if $b (i64.ge_u (local.get $i) (local.get $n)))
      (call $store_u8 (i64.add (local.get $o) (local.get $i)) (call $input_load_u8 (local.get $i)))
      (local.set $i (i64.add (local.get $i) (i64.const 1))) (br $l)))
    (local.get $o))
  (func $output (param $o i64) (call $output_set (local.get $o) (call $length (local.get $o))))`;
