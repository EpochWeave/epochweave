//! Conformance suite: every model in libs/kernel/kernel-rs/conformance must pass its own examples,
//! and every case in diagnostics.json must be rejected with the stated words.

use std::fs;
use std::path::PathBuf;

use serde_json::{json, Value};

fn dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join("conformance")
}

fn call(op: &str, input: &Value) -> Value {
    serde_json::from_str(&ew_kernel_core::calculate(op, &input.to_string())).expect("engine returns JSON")
}

#[test]
fn every_conformance_model_passes_its_examples() {
    let mut count = 0;
    let mut failures = Vec::new();
    for entry in fs::read_dir(dir()).expect("conformance directory") {
        let path = entry.expect("entry").path();
        let name = path.file_name().and_then(|n| n.to_str()).unwrap_or_default().to_string();
        if !name.ends_with(".json") || name == "diagnostics.json" {
            continue;
        }
        let model: Value = serde_json::from_str(&fs::read_to_string(&path).expect("read")).expect("valid JSON");
        let out = call("model.test", &json!({ "model": model }));
        match out.get("ok") {
            Some(ok) => {
                let results = ok["results"].as_array().cloned().unwrap_or_default();
                assert!(!results.is_empty(), "{name} has no examples");
                count += results.len();
                for r in results {
                    if r["passed"] != json!(true) {
                        failures.push(format!("{name} / {}: {}", r["name"], r));
                    }
                }
            }
            None => failures.push(format!("{name}: {out}")),
        }
    }
    assert!(failures.is_empty(), "failing examples:\n{}", failures.join("\n"));
    assert!(count >= 20, "expected at least 20 examples, found {count}");
}

#[test]
fn invalid_models_are_rejected_with_clear_diagnostics() {
    let cases: Value = serde_json::from_str(&fs::read_to_string(dir().join("diagnostics.json")).expect("read")).expect("valid JSON");
    for case in cases["cases"].as_array().expect("cases") {
        let out = call("model.check", &json!({ "model": case["model"] }));
        let ok = &out["ok"];
        assert_eq!(ok["valid"], json!(false), "{} should be rejected: {out}", case["name"]);
        let want = case["contains"].as_str().expect("contains");
        let text = ok["diagnostics"].as_array().map(|d| d.iter().filter_map(|x| x["message"].as_str()).collect::<Vec<_>>().join(" | ")).unwrap_or_default();
        assert!(text.contains(want), "{}: expected a diagnostic containing {want:?}, got {text}", case["name"]);
    }
}

#[test]
fn step_budget_stops_runaway_models() {
    let model = json!({ "inputs": { "xs": { "list": "number" } }, "elements": [
        { "kind": "value", "name": "a", "formula": "SUM(xs, x => SUM(xs, y => x * y))" } ] });
    let xs: Vec<Value> = (0..400).map(|i| json!(i)).collect();
    let out = call("model.evaluate", &json!({ "model": model, "input": { "xs": xs }, "maxSteps": 10000 }));
    assert_eq!(out["error"]["code"], json!("LIMIT"), "{out}");
}

#[test]
fn floats_never_enter_a_calculation() {
    let model = json!({ "inputs": { "x": "number" }, "elements": [{ "kind": "value", "name": "y", "formula": "x * 2" }] });
    let out: Value = serde_json::from_str(&ew_kernel_core::calculate("model.evaluate", &format!(r#"{{"model":{model},"input":{{"x":0.1}}}}"#))).expect("json");
    assert_eq!(out["error"]["code"], json!("INVALID_INPUT"), "{out}");
    let out = call("model.evaluate", &json!({ "model": model, "input": { "x": "0.1" } }));
    assert_eq!(out["ok"]["outputs"]["y"], json!("0.2"));
}

#[test]
fn currencies_never_mix() {
    let model = json!({ "inputs": { "a": "money", "b": "money" }, "elements": [{ "kind": "value", "name": "c", "formula": "a + b" }] });
    let out = call("model.evaluate", &json!({ "model": model, "input": { "a": { "amount": "1", "currency": "EUR" }, "b": { "amount": "1", "currency": "USD" } } }));
    assert_eq!(out["error"]["code"], json!("EVALUATION"));
    assert!(out["error"]["message"].as_str().unwrap_or_default().contains("EUR"), "{out}");
}

#[test]
fn all_checks_lists_every_failure_and_keeps_outputs() {
    let model = json!({
        "inputs": { "lines": { "list": { "record": { "q": "number" } } }, "limit": "number" },
        "elements": [
            { "kind": "value", "name": "total", "formula": "SUM(lines, l => l.q)" },
            { "kind": "check", "name": "underLimit", "formula": "total <= limit", "message": "over the limit" },
            { "kind": "check", "name": "positive", "collection": "lines", "formula": "q > 0", "message": "quantities must be positive" }
        ]
    });
    let input = json!({ "lines": [{ "q": "5" }, { "q": "-1" }, { "q": "0" }], "limit": "1" });
    let stop = call("model.evaluate", &json!({ "model": model, "input": input }));
    assert_eq!(stop["error"]["code"], json!("CHECK_FAILED"));
    let all = call("model.evaluate", &json!({ "model": model, "input": input, "allChecks": true }));
    assert_eq!(all["ok"]["outputs"]["total"], json!("4"));
    assert_eq!(
        all["ok"]["failedChecks"],
        json!([
            { "code": "CHECK_FAILED", "message": "over the limit", "element": "underLimit" },
            { "code": "CHECK_FAILED", "message": "quantities must be positive", "element": "positive", "item": 1 },
            { "code": "CHECK_FAILED", "message": "quantities must be positive", "element": "positive", "item": 2 }
        ])
    );
    // Regression: a check over a list that no value uses still runs.
    let only_check = json!({ "inputs": { "lines": { "list": { "record": { "q": "number" } } } }, "elements": [
        { "kind": "check", "name": "positive", "collection": "lines", "formula": "q > 0" } ] });
    let out = call("model.evaluate", &json!({ "model": only_check, "input": { "lines": [{ "q": "1" }, { "q": "-2" }] } }));
    assert_eq!(out["error"]["item"], json!(1), "{out}");
    let fine = call("model.evaluate", &json!({ "model": model, "input": { "lines": [{ "q": "1" }], "limit": "9" }, "allChecks": true }));
    assert_eq!(fine["ok"]["failedChecks"], json!([]));
}

#[test]
fn trace_explains_every_value() {
    let model = json!({ "inputs": { "lines": { "list": { "record": { "q": "number" } } } }, "elements": [
        { "kind": "value", "name": "double", "collection": "lines", "formula": "q * 2" },
        { "kind": "value", "name": "total", "formula": "SUM(lines, l => l.double)", "exceptions": [{ "when": "COUNT(lines) = 0", "then": "-1", "label": "no lines" }] } ] });
    let out = call("model.evaluate", &json!({ "model": model, "input": { "lines": [{ "q": "1" }, { "q": "2" }] }, "trace": true }));
    let trace = out["ok"]["trace"].as_array().expect("trace");
    assert_eq!(trace[0], json!({ "element": "double", "collection": "lines", "items": [{ "value": "2" }, { "value": "4" }] }));
    assert_eq!(trace[1], json!({ "element": "total", "value": "6" }));
    let out = call("model.evaluate", &json!({ "model": model, "input": { "lines": [] }, "trace": true }));
    assert_eq!(out["ok"]["trace"][1]["exception"], json!("no lines"));
}

#[test]
fn errors_point_at_the_formula() {
    let model = json!({ "elements": [{ "kind": "value", "name": "a", "formula": "1 / (2 - 2)" }] });
    let out = call("model.evaluate", &json!({ "model": model }));
    assert_eq!(out["error"]["element"], json!("a"));
    assert!(out["error"]["span"].is_array(), "{out}");
}

#[test]
fn formula_evaluate_for_editors() {
    let out = call("formula.evaluate", &json!({ "formula": "ROUND(price * 1.16, 0.05, \"up\")", "variables": { "price": { "type": "money", "value": { "amount": "10.01", "currency": "EUR" } } } }));
    assert_eq!(out["ok"]["value"], json!({ "amount": "11.65", "currency": "EUR" }), "{out}");
    assert_eq!(out["ok"]["type"], json!("money"));
}

#[test]
fn batch_evaluation_compiles_once() {
    let model = json!({ "inputs": { "x": "number" }, "elements": [{ "kind": "value", "name": "y", "formula": "1 / x" }] });
    let out = call("model.evaluateMany", &json!({ "model": model, "inputs": [{ "x": "4" }, { "x": "0" }] }));
    let r = out["ok"]["results"].as_array().expect("results");
    assert_eq!(r[0]["ok"]["outputs"]["y"], json!("0.25"));
    assert_eq!(r[1]["error"]["code"], json!("EVALUATION"));
}
