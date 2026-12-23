//! EpochWeave logic engine.
//!
//! The engine holds no business logic. It evaluates calculation models (data written by modules,
//! tenants or the AI) exactly and deterministically, explains every value, and stops runaway models.
//! It is compiled to WebAssembly and runs unchanged on servers, in browsers and on devices.
//!
//! Every call is `calculate(op, json) -> json`, returning `{"ok": ...}` or `{"error": {...}}`.
//! Operations:
//! - `abi.version` -> `{"abi": 3}`
//! - `model.check` `{model}` -> `{valid, diagnostics, types}`
//! - `model.evaluate` `{model, input, asOf?, trace?, maxSteps?, allChecks?}` -> `{outputs, trace?, steps, failedChecks?}`
//!   (with `allChecks`, failed checks are listed instead of stopping the calculation)
//! - `model.evaluateMany` `{model, inputs, asOf?, maxSteps?}` -> `{results: [{ok}|{error}]}`
//! - `model.test` `{model}` -> `{passed, results: [{name, passed, error?, differences}]}`
//! - `formula.evaluate` `{formula, variables: {name: {type, value}}, asOf?}` -> `{value, type}`

pub mod error;
pub mod eval;
pub mod model;
pub mod number;
pub mod syntax;
pub mod value;

use serde_json::{json, Map, Value as Json};

use error::EngineError;
use eval::{evaluate, Options, DEFAULT_MAX_STEPS};
use model::{compile, Model};
use value::{decode, decode_expected, parse_date, same};

/// Bumped on every incompatible change to operations or encodings.
pub const ABI_VERSION: u32 = 3;

fn err_json(e: &EngineError) -> Json {
    serde_json::to_value(e).unwrap_or_else(|_| json!({ "code": "EVALUATION", "message": e.message }))
}

fn invalid_model(diags: &[EngineError]) -> EngineError {
    let first = diags.first().map(|d| d.to_string()).unwrap_or_default();
    EngineError::model(format!("the model has {} problem(s); first: {first}", diags.len()))
}

fn compile_or_err(j: Option<&Json>) -> Result<Model, Json> {
    let j = j.ok_or_else(|| json!({ "error": err_json(&EngineError::bad_request("\"model\" is required")) }))?;
    compile(j).map_err(|diags| {
        let mut e = err_json(&invalid_model(&diags));
        e["diagnostics"] = Json::Array(diags.iter().map(err_json).collect());
        json!({ "error": e })
    })
}

fn options(req: &Map<String, Json>) -> Result<Options, EngineError> {
    let as_of = match req.get("asOf") {
        None | Some(Json::Null) => None,
        Some(Json::String(s)) => Some(parse_date(s)?),
        _ => return Err(EngineError::bad_request("asOf must be a date \"YYYY-MM-DD\"")),
    };
    let max_steps = match req.get("maxSteps") {
        None | Some(Json::Null) => DEFAULT_MAX_STEPS,
        Some(Json::Number(n)) => n.as_u64().filter(|v| *v > 0 && *v <= DEFAULT_MAX_STEPS).ok_or_else(|| EngineError::bad_request(format!("maxSteps must be between 1 and {DEFAULT_MAX_STEPS}")))?,
        _ => return Err(EngineError::bad_request("maxSteps must be a number")),
    };
    Ok(Options {
        as_of,
        trace: req.get("trace").and_then(Json::as_bool).unwrap_or(false),
        max_steps,
        all_checks: req.get("allChecks").and_then(Json::as_bool).unwrap_or(false),
    })
}

fn types_of(m: &Model) -> Json {
    let mut out = Map::new();
    for name in m.values.keys() {
        out.insert(name.clone(), m.output_type(name).to_spec());
    }
    for c in m.item_values.keys() {
        out.insert(c.clone(), m.output_type(c).to_spec());
    }
    for (name, t) in &m.func_types {
        out.insert(format!("{name}()"), m.concrete(t).to_spec());
    }
    Json::Object(out)
}

fn run_tests(m: &Model) -> Json {
    let mut results = Vec::new();
    let mut all = true;
    for ex in &m.examples {
        let mut r = json!({ "name": ex.name });
        let opts = Options { as_of: ex.as_of.as_deref().and_then(|d| parse_date(d).ok()), trace: false, max_steps: DEFAULT_MAX_STEPS, all_checks: false };
        let outcome = evaluate(m, &ex.input, &opts);
        let passed = match (&outcome, &ex.error) {
            (Err(e), Some(want)) => {
                let ok = e.message.contains(want.as_str());
                if !ok {
                    r["error"] = err_json(e);
                }
                ok
            }
            (Err(e), None) => {
                r["error"] = err_json(e);
                false
            }
            (Ok(_), Some(want)) => {
                r["error"] = json!({ "message": format!("expected an error containing \"{want}\", but the calculation succeeded") });
                false
            }
            (Ok(o), None) => {
                let mut diffs = Vec::new();
                for (name, expected_j) in &ex.expect {
                    let ty = m.output_type(name);
                    let actual_j = o.outputs.get(name).cloned().unwrap_or(Json::Null);
                    let matched = match (decode_expected(expected_j, &ty, name), decode(&actual_j, &ty, name)) {
                        (Ok(ev), Ok(av)) => same(&av, &ev, true),
                        _ => false,
                    };
                    if !o.outputs.contains_key(name) && !m.values.contains_key(name) && !m.item_values.contains_key(name) {
                        diffs.push(json!({ "output": name, "message": "not an output of this model" }));
                    } else if !matched {
                        diffs.push(json!({ "output": name, "expected": expected_j, "actual": actual_j }));
                    }
                }
                let ok = diffs.is_empty();
                r["differences"] = Json::Array(diffs);
                ok
            }
        };
        r["passed"] = json!(passed);
        all &= passed;
        results.push(r);
    }
    json!({ "passed": all, "results": results })
}

fn dispatch(op: &str, input: &str) -> Json {
    let req: Json = match serde_json::from_str(input) {
        Ok(v) => v,
        Err(e) => return json!({ "error": err_json(&EngineError::bad_request(format!("input is not valid JSON: {e}"))) }),
    };
    let empty = Map::new();
    let req_o = req.as_object().unwrap_or(&empty);
    match op {
        "abi.version" => json!({ "ok": { "abi": ABI_VERSION } }),
        "model.check" => {
            let Some(mj) = req_o.get("model") else { return json!({ "error": err_json(&EngineError::bad_request("\"model\" is required")) }) };
            match compile(mj) {
                Ok(m) => json!({ "ok": { "valid": true, "diagnostics": [], "types": types_of(&m) } }),
                Err(diags) => json!({ "ok": { "valid": false, "diagnostics": diags.iter().map(err_json).collect::<Vec<_>>() } }),
            }
        }
        "model.evaluate" => {
            let m = match compile_or_err(req_o.get("model")) {
                Ok(m) => m,
                Err(e) => return e,
            };
            let opts = match options(req_o) {
                Ok(o) => o,
                Err(e) => return json!({ "error": err_json(&e) }),
            };
            match evaluate(&m, req_o.get("input").unwrap_or(&Json::Object(Map::new())), &opts) {
                Ok(o) => {
                    let mut ok = json!({ "outputs": o.outputs, "steps": o.steps });
                    if opts.trace {
                        ok["trace"] = Json::Array(o.trace);
                    }
                    if opts.all_checks {
                        ok["failedChecks"] = Json::Array(o.failed_checks.iter().map(err_json).collect());
                    }
                    json!({ "ok": ok })
                }
                Err(e) => json!({ "error": err_json(&e) }),
            }
        }
        "model.evaluateMany" => {
            let m = match compile_or_err(req_o.get("model")) {
                Ok(m) => m,
                Err(e) => return e,
            };
            let mut opts = match options(req_o) {
                Ok(o) => o,
                Err(e) => return json!({ "error": err_json(&e) }),
            };
            opts.trace = false;
            let Some(Json::Array(inputs)) = req_o.get("inputs") else { return json!({ "error": err_json(&EngineError::bad_request("\"inputs\" must be a list")) }) };
            if inputs.len() > eval::MAX_LIST {
                return json!({ "error": err_json(&EngineError::limit(format!("at most {} inputs per call", eval::MAX_LIST))) });
            }
            let results: Vec<Json> = inputs
                .iter()
                .map(|i| match evaluate(&m, i, &opts) {
                    Ok(o) => json!({ "ok": { "outputs": o.outputs } }),
                    Err(e) => json!({ "error": err_json(&e) }),
                })
                .collect();
            json!({ "ok": { "results": results } })
        }
        "model.test" => match compile_or_err(req_o.get("model")) {
            Ok(m) => json!({ "ok": run_tests(&m) }),
            Err(e) => e,
        },
        "formula.evaluate" => {
            let Some(Json::String(formula)) = req_o.get("formula") else { return json!({ "error": err_json(&EngineError::bad_request("\"formula\" is required")) }) };
            let mut inputs = Map::new();
            let mut values = Map::new();
            if let Some(Json::Object(vars)) = req_o.get("variables") {
                for (k, v) in vars {
                    inputs.insert(k.clone(), v.get("type").cloned().unwrap_or(Json::Null));
                    values.insert(k.clone(), v.get("value").cloned().unwrap_or(Json::Null));
                }
            }
            let model = json!({ "inputs": inputs, "outputs": ["result"], "elements": [{ "kind": "value", "name": "result", "formula": formula }] });
            let m = match compile_or_err(Some(&model)) {
                Ok(m) => m,
                Err(e) => return e,
            };
            let opts = match options(req_o) {
                Ok(o) => o,
                Err(e) => return json!({ "error": err_json(&e) }),
            };
            match evaluate(&m, &Json::Object(values), &opts) {
                Ok(o) => json!({ "ok": { "value": o.outputs.get("result").cloned().unwrap_or(Json::Null), "type": m.output_type("result").to_spec() } }),
                Err(e) => json!({ "error": err_json(&e) }),
            }
        }
        other => json!({ "error": err_json(&EngineError::bad_request(format!("unknown operation \"{other}\""))) }),
    }
}

/// The single entry point used by every host (WebAssembly, tests).
pub fn calculate(op: &str, input: &str) -> String {
    dispatch(op, input).to_string()
}
