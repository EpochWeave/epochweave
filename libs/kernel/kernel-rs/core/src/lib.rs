//! EpochWeave calculation kernel: a fixed set of generic, deterministic maths building blocks
//! (exact money, rounding, progressive bands, capped percentages, ordered adjustments, tax splits,
//! pricing lookup, stock costing, proration). Compiled to a native Node addon and to WebAssembly so
//! results are identical on server, browser and offline devices.
//!
//! The kernel holds primitives only. It never contains country, industry, statutory, company or
//! product logic, rates, bands, thresholds or codes: those are data (rules) passed in by callers.
//! See docs/adr/0006-kernel-primitives-logic-as-data.md.
//!
//! Entry point: [`calculate`] takes an operation name and a JSON input and returns JSON:
//! `{"ok": <result>}` or `{"error": {"code": ..., "message": ...}}`. It never panics on bad input.

pub mod num;
pub mod pricing;
pub mod primitives;
pub mod rational;
pub mod rounding;
pub mod stock;
pub mod tax;

use serde::Serialize;

/// Kernel ABI version. Bump on any change to an operation's input or output shape.
pub const ABI_VERSION: u32 = 2;

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct KernelError {
    pub code: &'static str,
    pub message: String,
}

impl KernelError {
    pub fn invalid(message: &str) -> Self {
        Self { code: "VALIDATION_FAILED", message: message.to_string() }
    }
    pub fn not_found(message: &str) -> Self {
        Self { code: "NOT_FOUND", message: message.to_string() }
    }
    pub fn insufficient(message: &str) -> Self {
        Self { code: "INSUFFICIENT_STOCK", message: message.to_string() }
    }
}

fn run<I: serde::de::DeserializeOwned, O: Serialize>(input: &str, f: impl Fn(&I) -> Result<O, KernelError>) -> Result<serde_json::Value, KernelError> {
    let parsed: I = serde_json::from_str(input).map_err(|e| KernelError::invalid(&format!("bad input: {e}")))?;
    let out = f(&parsed)?;
    serde_json::to_value(out).map_err(|e| KernelError::invalid(&format!("serialize: {e}")))
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct AllocateInput {
    total: String,
    weights: Vec<String>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct TaxLineInput {
    amount: String,
    rate_bp: i64,
    inclusive: bool,
    #[serde(default)]
    rounding: rounding::Rounding,
}

/// Dispatch an operation. Returns a JSON string, always.
pub fn calculate(op: &str, input: &str) -> String {
    let result = match op {
        "abi.version" => Ok(serde_json::json!({ "abi": ABI_VERSION })),
        "document.compute" => run(input, tax::compute_document),
        "tax.line" => run(input, |i: &TaxLineInput| {
            let amount = num::parse_int("amount", &i.amount)?;
            let rate = i128::from(i.rate_bp);
            let (net, tax) = if i.inclusive {
                tax::split_inclusive(amount, rate, &i.rounding)?
            } else {
                (amount, tax::tax_exclusive(amount, rate, &i.rounding)?)
            };
            Ok(serde_json::json!({ "net": net.to_string(), "tax": tax.to_string(), "gross": (net + tax).to_string() }))
        }),
        "pricing.resolve" => run(input, pricing::resolve_price),
        "stock.cost" => run(input, stock::cost_movements),
        "bands.progressive" => run(input, primitives::progressive_bands),
        "percentage.capped" => run(input, primitives::capped_percentage),
        "adjustments.apply" => run(input, primitives::apply_adjustments),
        "prorate" => run(input, primitives::prorate),
        "period.days" => run(input, primitives::period_days),
        "money.allocate" => run(input, |i: &AllocateInput| {
            let total = num::parse_int("total", &i.total)?;
            let weights = i.weights.iter().map(|w| num::parse_int("weight", w)).collect::<Result<Vec<_>, _>>()?;
            Ok(num::allocate(total, &weights)?.iter().map(|p| p.to_string()).collect::<Vec<_>>())
        }),
        other => Err(KernelError::invalid(&format!("unknown operation {other}"))),
    };
    match result {
        Ok(v) => serde_json::json!({ "ok": v }).to_string(),
        Err(e) => serde_json::json!({ "error": e }).to_string(),
    }
}

#[cfg(test)]
mod golden {
    //! Runs the shared golden vectors (also run by kernel-ts against native and WASM builds).
    use super::calculate;
    use std::fs;

    #[test]
    fn golden_vectors_match() {
        let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/../vectors");
        let mut count = 0;
        for entry in fs::read_dir(dir).expect("vectors dir") {
            let path = entry.expect("entry").path();
            if path.extension().and_then(|e| e.to_str()) != Some("json") {
                continue;
            }
            let text = fs::read_to_string(&path).expect("read vector file");
            let cases: Vec<serde_json::Value> = serde_json::from_str(&text).expect("vector json");
            for case in cases {
                let name = case["name"].as_str().unwrap_or("?");
                let op = case["op"].as_str().expect("op");
                let got: serde_json::Value = serde_json::from_str(&calculate(op, &case["input"].to_string())).expect("result json");
                assert_eq!(got, case["expected"], "{}: {}", path.display(), name);
                count += 1;
            }
        }
        assert!(count > 0, "no golden vectors found");
    }
}
