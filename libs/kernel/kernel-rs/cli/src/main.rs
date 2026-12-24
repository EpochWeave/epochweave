//! `ew-engine-dev <op>` reads the JSON request on stdin and prints the engine's JSON answer.
//! Development only: production and CI run the WebAssembly build of the same core.

use std::io::{Read, Write};

fn main() {
    let op = std::env::args().nth(1).unwrap_or_default();
    let mut input = String::new();
    if std::io::stdin().read_to_string(&mut input).is_err() {
        std::process::exit(2);
    }
    let out = ew_kernel_core::calculate(&op, &input);
    let _ = std::io::stdout().write_all(out.as_bytes());
}
