;; Test fixture plugin (Extism ABI), written by hand so tests need no compiler toolchain.
;; prepare  -> {"values":{"code":"FW-1"}}
;; validate -> an error when the input contains REJECT, else no errors
;; step     -> passes its input to the ew_model host function and returns the reply
;; fetch    -> passes its input to the ew_http host function and returns the reply
(module
  (import "extism:host/env" "input_length" (func $input_length (result i64)))
  (import "extism:host/env" "input_load_u8" (func $input_load_u8 (param i64) (result i32)))
  (import "extism:host/env" "alloc" (func $alloc (param i64) (result i64)))
  (import "extism:host/env" "store_u8" (func $store_u8 (param i64 i32)))
  (import "extism:host/env" "length" (func $length (param i64) (result i64)))
  (import "extism:host/env" "output_set" (func $output_set (param i64 i64)))
  (import "extism:host/user" "ew_model" (func $ew_model (param i64) (result i64)))
  (import "extism:host/user" "ew_http" (func $ew_http (param i64) (result i64)))
  (memory (export "memory") 1)
  (data (i32.const 0) "{\"values\":{\"code\":\"FW-1\"}}")
  (data (i32.const 64) "{\"errors\":[{\"field\":\"title\",\"message\":\"A title may not say REJECT\"}]}")
  (data (i32.const 192) "{\"errors\":[]}")
  (data (i32.const 224) "REJECT")

  ;; Copy len bytes of linear memory at ptr into kernel memory and make them the output.
  (func $emit (param $ptr i32) (param $len i32) (local $o i64) (local $i i32)
    (local.set $o (call $alloc (i64.extend_i32_u (local.get $len))))
    (block $b (loop $l (br_if $b (i32.ge_u (local.get $i) (local.get $len)))
      (call $store_u8 (i64.add (local.get $o) (i64.extend_i32_u (local.get $i))) (i32.load8_u (i32.add (local.get $ptr) (local.get $i))))
      (local.set $i (i32.add (local.get $i) (i32.const 1))) (br $l)))
    (call $output_set (local.get $o) (i64.extend_i32_u (local.get $len))))

  (func $copy_input (result i64) (local $n i64) (local $o i64) (local $i i64)
    (local.set $n (call $input_length)) (local.set $o (call $alloc (local.get $n)))
    (block $b (loop $l (br_if $b (i64.ge_u (local.get $i) (local.get $n)))
      (call $store_u8 (i64.add (local.get $o) (local.get $i)) (call $input_load_u8 (local.get $i)))
      (local.set $i (i64.add (local.get $i) (i64.const 1))) (br $l)))
    (local.get $o))

  ;; Does the input contain the 6 bytes at linear memory 224?
  (func $contains_marker (result i32) (local $n i64) (local $i i64) (local $j i32) (local $ok i32)
    (local.set $n (call $input_length))
    (block $done (loop $outer
      (br_if $done (i64.gt_s (i64.add (local.get $i) (i64.const 6)) (local.get $n)))
      (local.set $ok (i32.const 1)) (local.set $j (i32.const 0))
      (block $mismatch (loop $inner (br_if $mismatch (i32.ge_u (local.get $j) (i32.const 6)))
        (if (i32.ne (call $input_load_u8 (i64.add (local.get $i) (i64.extend_i32_u (local.get $j)))) (i32.load8_u (i32.add (i32.const 224) (local.get $j))))
          (then (local.set $ok (i32.const 0)) (br $mismatch)))
        (local.set $j (i32.add (local.get $j) (i32.const 1))) (br $inner)))
      (if (local.get $ok) (then (return (i32.const 1))))
      (local.set $i (i64.add (local.get $i) (i64.const 1))) (br $outer)))
    (i32.const 0))

  (func (export "prepare") (result i32) (call $emit (i32.const 0) (i32.const 26)) (i32.const 0))
  (func (export "validate") (result i32)
    (if (call $contains_marker) (then (call $emit (i32.const 64) (i32.const 69))) (else (call $emit (i32.const 192) (i32.const 13))))
    (i32.const 0))
  (func (export "step") (result i32) (local $o i64)
    (local.set $o (call $ew_model (call $copy_input)))
    (call $output_set (local.get $o) (call $length (local.get $o)))
    (i32.const 0))
  (func (export "fetch") (result i32) (local $o i64)
    (local.set $o (call $ew_http (call $copy_input)))
    (call $output_set (local.get $o) (call $length (local.get $o)))
    (i32.const 0))
)
