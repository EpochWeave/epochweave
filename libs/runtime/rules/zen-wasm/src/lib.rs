//! ZEN expression language (zen-expression, MIT, unmodified) compiled to WebAssembly. Pinned to the
//! version inside the @gorules/zen-engine Node binding so server and offline evaluation match.
//! One entry point: `zen_eval(kind, expression, contextJson)` -> `{"ok": value}` or `{"error": message}`.
//!
//! Numbers leave as exact decimal text (`Decimal::normalize().to_string()`), and JavaScript's
//! correctly rounded `JSON.parse` turns them into doubles. That is the same conversion the native
//! binding performs, so both sides produce bit-identical numbers (enforced by the parity suite).

use std::fmt::Write;

use rust_decimal::Decimal;
use wasm_bindgen::prelude::wasm_bindgen;
use zen_expression::variable::Symbol;
use zen_expression::{evaluate_expression, evaluate_unary_expression, Variable};

/// JSON -> ZEN value with numbers taken from their shortest round-trip text, exactly as the native
/// binding receives JavaScript numbers (so 4361.154 becomes the decimal 4361.154, not its binary
/// approximation).
fn to_variable(v: &serde_json::Value) -> Variable {
    match v {
        serde_json::Value::Null => Variable::Null,
        serde_json::Value::Bool(b) => Variable::Bool(*b),
        serde_json::Value::Number(n) => {
            if let Some(u) = n.as_u64() {
                return Variable::Number(u.into());
            }
            if let Some(i) = n.as_i64() {
                return Variable::Number(i.into());
            }
            let Some(f) = n.as_f64() else { return Variable::Null };
            let text = format!("{f}");
            Decimal::from_str_exact(&text)
                .or_else(|_| Decimal::from_scientific(&text))
                .ok()
                .or_else(|| Decimal::try_from(f).ok())
                .map(Variable::Number)
                .unwrap_or(Variable::Null)
        }
        serde_json::Value::String(s) => Variable::String(Symbol::from(s.as_str())),
        serde_json::Value::Array(items) => Variable::from_array(items.iter().map(to_variable).collect()),
        serde_json::Value::Object(map) => Variable::from_object(map.iter().map(|(k, val)| (Symbol::from(k.as_str()), to_variable(val))).collect()),
    }
}

fn write_str(out: &mut String, s: &str) {
    // serde_json escapes strings exactly as JSON requires.
    out.push_str(&serde_json::to_string(s).unwrap_or_else(|_| "\"\"".to_string()));
}

/// Serialize a ZEN value to JSON, mirroring zen-types' `Serialize` except for exact number text.
fn write_json(v: &Variable, out: &mut String) {
    match v {
        Variable::Null => out.push_str("null"),
        Variable::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        Variable::Number(n) => {
            let _ = write!(out, "{}", n.normalize());
        }
        Variable::String(s) => write_str(out, s.as_ref()),
        Variable::Array(items) => {
            out.push('[');
            for (i, item) in items.borrow().iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                write_json(item, out);
            }
            out.push(']');
        }
        Variable::Object(map) => {
            out.push('{');
            for (i, (k, val)) in map.borrow().iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                write_str(out, k.as_ref());
                out.push(':');
                write_json(val, out);
            }
            out.push('}');
        }
        Variable::Dynamic(d) => write_str(out, &d.to_string()),
    }
}

fn error_json(message: &str) -> String {
    let mut out = String::from("{\"error\":");
    write_str(&mut out, message);
    out.push('}');
    out
}

/// Evaluate a "standard" or "unary" ZEN expression against a JSON context.
#[wasm_bindgen]
pub fn zen_eval(kind: &str, expression: &str, context_json: &str) -> String {
    let ctx: serde_json::Value = match serde_json::from_str(context_json) {
        Ok(v) => v,
        Err(e) => return error_json(&format!("bad context: {e}")),
    };
    let ctx = to_variable(&ctx);
    match kind {
        "unary" => match evaluate_unary_expression(expression, ctx) {
            Ok(b) => format!("{{\"ok\":{b}}}"),
            Err(e) => error_json(&e.to_string()),
        },
        "standard" => match evaluate_expression(expression, ctx) {
            Ok(v) => {
                let mut out = String::from("{\"ok\":");
                write_json(&v, &mut out);
                out.push('}');
                out
            }
            Err(e) => error_json(&e.to_string()),
        },
        other => error_json(&format!("unknown expression kind {other}")),
    }
}

#[cfg(test)]
mod tests {
    use super::zen_eval;

    #[test]
    fn evaluates() {
        assert_eq!(zen_eval("unary", "> 3", r#"{"$": 5}"#), r#"{"ok":true}"#);
        assert_eq!(zen_eval("standard", "a * 15 / 100", r#"{"a": 333}"#), r#"{"ok":49.95}"#);
        assert_eq!(zen_eval("standard", "'x'", "{}"), r#"{"ok":"x"}"#);
    }
}
