//! Calculation models: definition, parsing and type checking.
//!
//! A model is data. It declares typed inputs and a list of elements:
//! - `value`: a named formula, optionally computed once per item of a collection (an input list of
//!   records), with ordered exceptions ("rule, unless ...").
//! - `parameter`: a typed value with dated versions; the version in force on `asOf` is used.
//! - `table`: a decision table called like a function; rows match on unary tests.
//! - `function`: a reusable formula with typed arguments.
//! - `check`: a condition that must hold, or the result is rejected.
//! - `example`: an input with expected outputs (or an expected error), run by `model.test`.
//!
//! The engine knows no business concepts. Everything a business calculates is written here.

use std::collections::{BTreeMap, HashMap};

use serde_json::{Map, Value as Json};

use crate::error::EngineError;
use crate::syntax::{parse_cell, parse_formula, BinOp, Expr, ExprKind, Test};
use crate::value::{check_name, decode, parse_date, Type, Value};

pub const MAX_ELEMENTS: usize = 2_000;

#[derive(Debug, Clone)]
pub struct Exception {
    pub when: Expr,
    pub then: Expr,
    pub label: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ValueDef {
    pub name: String,
    pub collection: Option<String>,
    /// Declared type: the shape other layers rely on. The formula and exceptions must fit it.
    pub declared: Option<Type>,
    pub formula: Expr,
    pub exceptions: Vec<Exception>,
}

#[derive(Debug, Clone)]
pub struct ParamDef {
    pub ty: Type,
    /// (effective-from day, value), sorted by day.
    pub versions: Vec<(i64, Value)>,
}

#[derive(Debug, Clone)]
pub struct Row {
    /// One cell per table parameter; each cell is a list of alternative tests.
    pub when: Vec<Vec<Test>>,
    /// One formula per table output, in the order of `outputs`.
    pub then: Vec<Expr>,
}

#[derive(Debug, Clone)]
pub struct TableDef {
    pub params: Vec<(String, Type)>,
    pub collect: bool,
    pub outputs: Vec<String>,
    pub rows: Vec<Row>,
}

#[derive(Debug, Clone)]
pub struct FuncDef {
    pub params: Vec<(String, Type)>,
    pub body: Expr,
}

#[derive(Debug, Clone)]
pub struct CheckDef {
    pub name: String,
    pub collection: Option<String>,
    pub formula: Expr,
    pub message: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ExampleDef {
    pub name: String,
    pub as_of: Option<String>,
    pub input: Json,
    pub expect: Map<String, Json>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum NodeRef {
    Value(String),
    Item(String, String),
}

#[derive(Debug, Clone, Default)]
pub struct Model {
    pub inputs: BTreeMap<String, Type>,
    /// Collection name (an input list of records) -> its record fields.
    pub collections: BTreeMap<String, BTreeMap<String, Type>>,
    pub values: BTreeMap<String, ValueDef>,
    pub item_values: BTreeMap<String, BTreeMap<String, ValueDef>>,
    pub params: BTreeMap<String, ParamDef>,
    pub tables: BTreeMap<String, TableDef>,
    pub functions: BTreeMap<String, FuncDef>,
    pub checks: Vec<CheckDef>,
    pub examples: Vec<ExampleDef>,
    pub outputs: Vec<String>,
    // Filled by the checker.
    pub order: Vec<NodeRef>,
    pub types: HashMap<NodeRef, Type>,
    pub table_types: HashMap<String, Vec<Type>>,
    pub func_types: HashMap<String, Type>,
}

pub const BUILTINS: &[&str] = &[
    "IF", "COALESCE", "ISBLANK", "ERROR", "ROUND", "ABS", "MIN", "MAX", "CLAMP", "SUM", "COUNT", "AVERAGE", "MAP", "FILTER", "FIRST", "LAST", "AT", "SORT", "UNIQUE", "CONTAINS",
    "REDUCE", "APPEND", "ALLOCATE", "SPLITBANDS", "BANDS", "CONSUME", "PRORATE", "MONEY", "AMOUNT", "CURRENCY", "TEXT", "DATE", "YEAR", "MONTH", "DAY", "DAYS", "ADDDAYS", "EDATE",
    "EOMONTH", "POSITION",
];

pub fn is_builtin(name: &str) -> bool {
    BUILTINS.contains(&name.to_ascii_uppercase().as_str())
}

pub fn is_keyword(name: &str) -> bool {
    ["AND", "OR", "NOT", "TRUE", "FALSE", "NULL"].contains(&name.to_ascii_uppercase().as_str())
}

fn str_field<'a>(o: &'a Map<String, Json>, key: &str, where_: &str) -> Result<&'a str, EngineError> {
    o.get(key).and_then(Json::as_str).ok_or_else(|| EngineError::model(format!("{where_}: \"{key}\" is required and must be text")))
}

fn formula_of(o: &Map<String, Json>, key: &str, element: &str) -> Result<Expr, EngineError> {
    let src = str_field(o, key, element)?;
    parse_formula(src).map_err(|e| e.in_element(element))
}

fn typed_params(o: &Map<String, Json>, element: &str) -> Result<Vec<(String, Type)>, EngineError> {
    let mut out: Vec<(String, Type)> = Vec::new();
    let list = match o.get("parameters") {
        None => return Ok(out),
        Some(Json::Array(a)) => a,
        _ => return Err(EngineError::model(format!("{element}: \"parameters\" must be a list"))),
    };
    for (i, p) in list.iter().enumerate() {
        let Json::Object(po) = p else { return Err(EngineError::model(format!("{element}: parameter {i} must be {{\"name\", \"type\"}}"))) };
        let name = str_field(po, "name", element)?;
        check_name(name, element)?;
        if out.iter().any(|(n, _)| n == name) {
            return Err(EngineError::model(format!("{element}: parameter \"{name}\" appears twice")));
        }
        out.push((name.to_string(), Type::from_spec(po.get("type").unwrap_or(&Json::Null), &format!("{element}.{name}"))?));
    }
    Ok(out)
}

impl Model {
    /// Parse a model. Structural problems are returned all at once.
    pub fn parse(j: &Json) -> Result<Model, Vec<EngineError>> {
        let mut errs = Vec::new();
        let mut m = Model::default();
        let Json::Object(root) = j else {
            return Err(vec![EngineError::model("a model must be an object with \"inputs\" and \"elements\"")]);
        };
        if let Some(inputs) = root.get("inputs") {
            match inputs {
                Json::Object(o) => {
                    for (k, spec) in o {
                        match check_name(k, "inputs").and_then(|_| Type::from_spec(spec, &format!("inputs.{k}"))) {
                            Ok(t) => {
                                m.inputs.insert(k.clone(), t);
                            }
                            Err(e) => errs.push(e),
                        }
                    }
                }
                _ => errs.push(EngineError::model("\"inputs\" must map input names to types")),
            }
        }
        let elements = match root.get("elements") {
            Some(Json::Array(a)) => a.clone(),
            None => vec![],
            _ => return Err(vec![EngineError::model("\"elements\" must be a list")]),
        };
        if elements.len() > MAX_ELEMENTS {
            return Err(vec![EngineError::limit(format!("a model is limited to {MAX_ELEMENTS} elements"))]);
        }
        // Inputs may also be elements, so a layer can add one without restating the others.
        for el in &elements {
            if el.get("kind").and_then(Json::as_str) != Some("input") {
                continue;
            }
            let parsed = (|| {
                let Json::Object(o) = el else { return Err(EngineError::model("each element must be an object")) };
                let name = str_field(o, "name", "input element")?;
                check_name(name, "input")?;
                if is_keyword(name) {
                    return Err(EngineError::model(format!("\"{name}\" is a built-in name")));
                }
                if m.inputs.contains_key(name) {
                    return Err(EngineError::model(format!("input \"{name}\" is declared twice")));
                }
                let t = Type::from_spec(o.get("type").unwrap_or(&Json::Null), &format!("inputs.{name}"))?;
                m.inputs.insert(name.to_string(), t);
                Ok(())
            })();
            if let Err(e) = parsed {
                errs.push(e);
            }
        }
        let mut taken: HashMap<String, &'static str> = m.inputs.keys().map(|k| (k.clone(), "input")).collect();
        for el in &elements {
            if el.get("kind").and_then(Json::as_str) == Some("input") {
                continue;
            }
            if let Err(e) = m.parse_element(el, &mut taken) {
                errs.push(e);
            }
        }
        match root.get("outputs") {
            Some(Json::Array(a)) => {
                for o in a {
                    match o.as_str() {
                        Some(n) if m.values.contains_key(n) || m.inputs.contains_key(n) => m.outputs.push(n.to_string()),
                        Some(n) => errs.push(EngineError::model(format!("outputs: \"{n}\" is not a value or input of this model"))),
                        None => errs.push(EngineError::model("outputs must be a list of names")),
                    }
                }
            }
            None => {
                m.outputs = m.values.keys().cloned().collect();
                m.outputs.extend(m.item_values.keys().cloned());
            }
            _ => errs.push(EngineError::model("\"outputs\" must be a list of names")),
        }
        if errs.is_empty() {
            Ok(m)
        } else {
            Err(errs)
        }
    }

    fn parse_element(&mut self, el: &Json, taken: &mut HashMap<String, &'static str>) -> Result<(), EngineError> {
        let Json::Object(o) = el else { return Err(EngineError::model("each element must be an object")) };
        let kind = str_field(o, "kind", "element")?;
        let name = str_field(o, "name", &format!("{kind} element"))?.to_string();
        if kind == "example" || kind == "check" {
            // Examples and checks are named in plain words.
            if name.trim().is_empty() || name.chars().count() > 200 {
                return Err(EngineError::model(format!("{kind}: a name of 1 to 200 characters is required")));
            }
        } else {
            check_name(&name, kind)?;
        }
        let label = name.clone();
        let collection = match o.get("collection") {
            None | Some(Json::Null) => None,
            Some(Json::String(c)) => {
                let fields = match self.inputs.get(c) {
                    Some(Type::List(t)) => match t.as_ref() {
                        Type::Record(f) => f.clone(),
                        _ => return Err(EngineError::model(format!("collection \"{c}\" must be an input list of records")).in_element(&label)),
                    },
                    _ => return Err(EngineError::model(format!("collection \"{c}\" is not an input list of records")).in_element(&label)),
                };
                self.collections.entry(c.clone()).or_insert(fields);
                Some(c.clone())
            }
            _ => return Err(EngineError::model("\"collection\" must be the name of an input list").in_element(&label)),
        };
        let claim = |what: &'static str, taken: &mut HashMap<String, &'static str>| -> Result<(), EngineError> {
            // Tables and functions are called like built-ins, so they cannot share a built-in's name.
            let callable = what == "table" || what == "function";
            if is_keyword(&name) || (callable && is_builtin(&name)) {
                return Err(EngineError::model(format!("\"{name}\" is a built-in name")).in_element(&label));
            }
            if let Some(prev) = taken.get(&name) {
                return Err(EngineError::model(format!("the name \"{name}\" is already used by a {prev}")).in_element(&label));
            }
            taken.insert(name.clone(), what);
            Ok(())
        };
        match kind {
            "value" => {
                let formula = formula_of(o, "formula", &label)?;
                let mut exceptions = Vec::new();
                if let Some(ex) = o.get("exceptions") {
                    let Json::Array(list) = ex else { return Err(EngineError::model("\"exceptions\" must be a list").in_element(&label)) };
                    for x in list {
                        let Json::Object(xo) = x else { return Err(EngineError::model("each exception needs \"when\" and \"then\"").in_element(&label)) };
                        exceptions.push(Exception {
                            when: formula_of(xo, "when", &label)?,
                            then: formula_of(xo, "then", &label)?,
                            label: xo.get("label").and_then(Json::as_str).map(str::to_string),
                        });
                    }
                }
                let declared = match o.get("type") {
                    None | Some(Json::Null) => None,
                    Some(spec) => Some(Type::from_spec(spec, &label)?),
                };
                let def = ValueDef { name: name.clone(), collection: collection.clone(), declared, formula, exceptions };
                match collection {
                    Some(c) => {
                        let fields = &self.collections[&c];
                        if fields.contains_key(&name) {
                            return Err(EngineError::model(format!("\"{name}\" is already a field of {c}")).in_element(&label));
                        }
                        let entry = self.item_values.entry(c.clone()).or_default();
                        if entry.contains_key(&name) {
                            return Err(EngineError::model(format!("{c} already has a value named \"{name}\"")).in_element(&label));
                        }
                        entry.insert(name, def);
                    }
                    None => {
                        claim("value", taken)?;
                        self.values.insert(name, def);
                    }
                }
            }
            "parameter" => {
                claim("parameter", taken)?;
                let ty = Type::from_spec(o.get("type").unwrap_or(&Json::Null), &label)?;
                let Some(Json::Array(vs)) = o.get("versions") else {
                    return Err(EngineError::model("a parameter needs \"versions\": [{\"from\": \"YYYY-MM-DD\", \"value\": ...}]").in_element(&label));
                };
                let mut versions = Vec::new();
                for v in vs {
                    let Json::Object(vo) = v else { return Err(EngineError::model("each version needs \"from\" and \"value\"").in_element(&label)) };
                    let from = parse_date(str_field(vo, "from", &label)?).map_err(|e| EngineError::model(e.message).in_element(&label))?;
                    if versions.iter().any(|(d, _)| *d == from) {
                        return Err(EngineError::model("two versions start on the same date").in_element(&label));
                    }
                    let value = decode(vo.get("value").unwrap_or(&Json::Null), &ty, &label).map_err(|e| EngineError::model(e.message).in_element(&label))?;
                    versions.push((from, value));
                }
                versions.sort_by_key(|(d, _)| *d);
                self.params.insert(name, ParamDef { ty, versions });
            }
            "table" => {
                claim("table", taken)?;
                let params = typed_params(o, &label)?;
                let collect = match o.get("hitPolicy").and_then(Json::as_str).unwrap_or("first") {
                    "first" => false,
                    "collect" => true,
                    other => return Err(EngineError::model(format!("hitPolicy \"{other}\" is not supported; use first or collect")).in_element(&label)),
                };
                let outputs: Vec<String> = match o.get("outputs") {
                    Some(Json::Array(a)) => a.iter().map(|x| x.as_str().map(str::to_string).ok_or_else(|| EngineError::model("outputs must be names").in_element(&label))).collect::<Result<_, _>>()?,
                    _ => return Err(EngineError::model("a table needs \"outputs\": [names]").in_element(&label)),
                };
                if outputs.is_empty() {
                    return Err(EngineError::model("a table needs at least one output").in_element(&label));
                }
                for out in &outputs {
                    check_name(out, &label)?;
                }
                let Some(Json::Array(rows_j)) = o.get("rows") else { return Err(EngineError::model("a table needs \"rows\"").in_element(&label)) };
                let mut rows = Vec::new();
                for (ri, r) in rows_j.iter().enumerate() {
                    let at = format!("{label} row {}", ri + 1);
                    let Json::Object(ro) = r else { return Err(EngineError::model("each row needs \"when\" and \"then\"").in_element(&at)) };
                    let when_j = match ro.get("when") {
                        Some(Json::Array(a)) => a.clone(),
                        None => vec![],
                        _ => return Err(EngineError::model("\"when\" must be a list of conditions, one per table parameter").in_element(&at)),
                    };
                    if when_j.len() != params.len() && !(when_j.is_empty()) {
                        return Err(EngineError::model(format!("{} conditions given for {} parameters", when_j.len(), params.len())).in_element(&at));
                    }
                    let mut when = Vec::new();
                    for (ci, _) in params.iter().enumerate() {
                        let cell = when_j.get(ci).and_then(Json::as_str).unwrap_or("-");
                        when.push(parse_cell(cell).map_err(|e| e.in_element(&at))?);
                    }
                    let Some(Json::Object(then_j)) = ro.get("then") else { return Err(EngineError::model("\"then\" must map each output to a formula").in_element(&at)) };
                    if let Some(extra) = then_j.keys().find(|k| !outputs.contains(k)) {
                        return Err(EngineError::model(format!("\"{extra}\" is not an output of this table")).in_element(&at));
                    }
                    let mut then = Vec::new();
                    for out in &outputs {
                        then.push(match then_j.get(out) {
                            Some(Json::String(s)) => parse_formula(s).map_err(|e| e.in_element(&at))?,
                            None => Expr::new(ExprKind::Null, [0, 0]),
                            _ => return Err(EngineError::model(format!("output \"{out}\" must be a formula (text)")).in_element(&at)),
                        });
                    }
                    rows.push(Row { when, then });
                }
                self.tables.insert(name, TableDef { params, collect, outputs, rows });
            }
            "function" => {
                claim("function", taken)?;
                let params = typed_params(o, &label)?;
                let body = formula_of(o, "formula", &label)?;
                self.functions.insert(name, FuncDef { params, body });
            }
            "check" => {
                self.checks.push(CheckDef {
                    name: name.clone(),
                    collection,
                    formula: formula_of(o, "formula", &label)?,
                    message: o.get("message").and_then(Json::as_str).map(str::to_string),
                });
            }
            "example" => {
                self.examples.push(ExampleDef {
                    name,
                    as_of: o.get("asOf").and_then(Json::as_str).map(str::to_string),
                    input: o.get("input").cloned().unwrap_or(Json::Object(Map::new())),
                    expect: match o.get("expect") {
                        Some(Json::Object(e)) => e.clone(),
                        None => Map::new(),
                        _ => return Err(EngineError::model("\"expect\" must map output names to values").in_element(&label)),
                    },
                    error: o.get("error").and_then(Json::as_str).map(str::to_string),
                });
            }
            other => return Err(EngineError::model(format!("unknown element kind \"{other}\"; use input, value, parameter, table, function, check or example")).in_element(&label)),
        }
        Ok(())
    }

    /// Type of a collection item as a concrete record (input fields plus computed values).
    pub fn item_record(&self, c: &str) -> Type {
        let mut fields = self.collections.get(c).cloned().unwrap_or_default();
        if let Some(vals) = self.item_values.get(c) {
            for name in vals.keys() {
                let t = self.types.get(&NodeRef::Item(c.to_string(), name.clone())).cloned().unwrap_or(Type::Any);
                fields.insert(name.clone(), self.concrete(&t));
            }
        }
        Type::Record(fields)
    }

    pub fn concrete(&self, t: &Type) -> Type {
        match t {
            Type::Item(c) => self.item_record(c),
            Type::List(x) => Type::List(Box::new(self.concrete(x))),
            Type::Record(f) => Type::Record(f.iter().map(|(k, v)| (k.clone(), self.concrete(v))).collect()),
            other => other.clone(),
        }
    }

    /// Declared or inferred type of an output name.
    pub fn output_type(&self, name: &str) -> Type {
        if let Some(t) = self.types.get(&NodeRef::Value(name.to_string())) {
            return self.concrete(t);
        }
        if self.item_values.contains_key(name) {
            return Type::List(Box::new(self.item_record(name)));
        }
        self.inputs.get(name).cloned().unwrap_or(Type::Any)
    }
}

// ---------------------------------------------------------------- type checker

#[derive(Clone, PartialEq, Eq, Hash)]
enum Key {
    Node(NodeRef),
    Table(String),
    Func(String),
}

enum State {
    Visiting,
    Done,
}

#[derive(Clone, Default)]
struct Scope {
    locals: Vec<(String, Type)>,
    collection: Option<String>,
    /// Inside a function or table body: only its arguments, parameters, tables and functions.
    pure: bool,
}

pub struct Checker<'m> {
    m: &'m Model,
    state: HashMap<Key, State>,
    diagnostics: Vec<EngineError>,
    order: Vec<NodeRef>,
    types: HashMap<NodeRef, Type>,
    table_types: HashMap<String, Vec<Type>>,
    func_types: HashMap<String, Type>,
}

/// What the checker learns about a model.
pub struct Checked {
    pub diagnostics: Vec<EngineError>,
    pub order: Vec<NodeRef>,
    pub types: HashMap<NodeRef, Type>,
    pub table_types: HashMap<String, Vec<Type>>,
    pub func_types: HashMap<String, Type>,
}

pub fn unify(a: &Type, b: &Type) -> Option<Type> {
    match (a, b) {
        _ if a == b => Some(a.clone()),
        (Type::Null | Type::Any, x) | (x, Type::Null | Type::Any) => Some(x.clone()),
        (Type::List(x), Type::List(y)) => Some(Type::List(Box::new(unify(x, y)?))),
        (Type::Record(f), Type::Record(g)) if f.len() == g.len() => {
            let mut out = BTreeMap::new();
            for (k, v) in f {
                out.insert(k.clone(), unify(v, g.get(k)?)?);
            }
            Some(Type::Record(out))
        }
        _ => None,
    }
}

fn is_numeric(t: &Type) -> bool {
    matches!(t, Type::Number | Type::Money | Type::Null | Type::Any)
}

fn err(e: &Expr, msg: impl Into<String>) -> EngineError {
    EngineError::model(msg).at_span(e.span)
}

impl<'m> Checker<'m> {
    pub fn new(m: &'m Model) -> Self {
        Checker { m, state: HashMap::new(), diagnostics: Vec::new(), order: Vec::new(), types: HashMap::new(), table_types: HashMap::new(), func_types: HashMap::new() }
    }

    /// Check every element. Afterwards the model holds types and the evaluation order.
    pub fn run(mut self) -> Checked {
        let mut keys: Vec<Key> = self.m.values.keys().map(|n| Key::Node(NodeRef::Value(n.clone()))).collect();
        for (c, vals) in &self.m.item_values {
            keys.extend(vals.keys().map(|n| Key::Node(NodeRef::Item(c.clone(), n.clone()))));
        }
        keys.extend(self.m.tables.keys().map(|n| Key::Table(n.clone())));
        keys.extend(self.m.functions.keys().map(|n| Key::Func(n.clone())));
        for k in keys {
            if let Err(e) = self.visit(&k) {
                self.diagnostics.push(e);
            }
        }
        let m = self.m;
        for c in &m.checks {
            let scope = Scope { collection: c.collection.clone(), ..Default::default() };
            match self.expr(&c.formula, &scope) {
                Ok(Type::Bool | Type::Null | Type::Any) => {}
                Ok(t) => self.diagnostics.push(err(&c.formula, format!("a check must be yes/no, not {t}")).in_element(&c.name)),
                Err(e) => self.diagnostics.push(e.in_element(&c.name)),
            }
        }
        // parameters' declared types are already enforced when their versions are decoded
        Checked { diagnostics: self.diagnostics, order: self.order, types: self.types, table_types: self.table_types, func_types: self.func_types }
    }

    fn visit(&mut self, k: &Key) -> Result<(), EngineError> {
        match self.state.get(k) {
            Some(State::Done) => return Ok(()),
            Some(State::Visiting) => {
                let what = match k {
                    Key::Node(NodeRef::Value(n)) | Key::Table(n) | Key::Func(n) => n.clone(),
                    Key::Node(NodeRef::Item(c, n)) => format!("{c}.{n}"),
                };
                return Err(EngineError::model(format!("\"{what}\" depends on itself (a circular reference)")));
            }
            None => {}
        }
        self.state.insert(k.clone(), State::Visiting);
        let result = self.visit_inner(k);
        self.state.insert(k.clone(), State::Done);
        result
    }

    fn visit_inner(&mut self, k: &Key) -> Result<(), EngineError> {
        match k {
            Key::Node(node) => {
                let m = self.m;
                let def = match node {
                    NodeRef::Value(n) => &m.values[n],
                    NodeRef::Item(c, n) => &m.item_values[c][n],
                };
                let scope = Scope { collection: def.collection.clone(), ..Default::default() };
                let outcome = (|| {
                    let mut t = self.expr(&def.formula, &scope)?;
                    for ex in &def.exceptions {
                        let w = self.expr(&ex.when, &scope)?;
                        if !matches!(w, Type::Bool | Type::Null | Type::Any) {
                            return Err(err(&ex.when, format!("an exception's condition must be yes/no, not {w}")));
                        }
                        let tt = self.expr(&ex.then, &scope)?;
                        t = unify(&t, &tt).ok_or_else(|| err(&ex.then, format!("this exception gives {tt}, but the value is {t}")))?;
                    }
                    if let Some(d) = &def.declared {
                        if unify(d, &t).is_none() {
                            return Err(err(&def.formula, format!("the value is declared as {d}, but the formula gives {t}")));
                        }
                        return Ok(d.clone());
                    }
                    Ok(t)
                })();
                let ty = outcome.as_ref().cloned().unwrap_or(Type::Any);
                self.types.insert(node.clone(), ty);
                self.order.push(node.clone());
                outcome.map(|_| ()).map_err(|e| e.in_element(&def.name))
            }
            Key::Table(n) => {
                let m = self.m;
                let t = &m.tables[n];
                let scope = Scope { locals: t.params.clone(), pure: true, ..Default::default() };
                let mut out_types = vec![Type::Null; t.outputs.len()];
                let mut first_err = None;
                for (ri, row) in t.rows.iter().enumerate() {
                    let at = format!("{n} row {}", ri + 1);
                    for (ci, cell) in row.when.iter().enumerate() {
                        let pt = &t.params[ci].1;
                        for test in cell {
                            if let Err(e) = self.test(test, pt, &scope) {
                                first_err.get_or_insert(e.in_element(&at));
                            }
                        }
                    }
                    for (oi, f) in row.then.iter().enumerate() {
                        match self.expr(f, &scope) {
                            Ok(ft) => match unify(&out_types[oi], &ft) {
                                Some(u) => out_types[oi] = u,
                                None => {
                                    first_err.get_or_insert(err(f, format!("output \"{}\" is {} in earlier rows but {ft} here", t.outputs[oi], out_types[oi])).in_element(&at));
                                }
                            },
                            Err(e) => {
                                first_err.get_or_insert(e.in_element(&at));
                            }
                        }
                    }
                }
                self.table_types.insert(n.clone(), out_types);
                first_err.map_or(Ok(()), Err)
            }
            Key::Func(n) => {
                let m = self.m;
                let f = &m.functions[n];
                let scope = Scope { locals: f.params.clone(), pure: true, ..Default::default() };
                let r = self.expr(&f.body, &scope);
                self.func_types.insert(n.clone(), r.as_ref().cloned().unwrap_or(Type::Any));
                r.map(|_| ()).map_err(|e| e.in_element(n))
            }
        }
    }

    fn test(&mut self, t: &Test, against: &Type, scope: &Scope) -> Result<(), EngineError> {
        let check_cmp = |me: &mut Self, e: &Expr, ordered: bool| -> Result<(), EngineError> {
            let et = me.expr(e, scope)?;
            if unify(&et, against).is_none() {
                return Err(err(e, format!("compares {against} with {et}")));
            }
            if ordered && !matches!(against, Type::Number | Type::Money | Type::Date | Type::Text | Type::Null | Type::Any) {
                return Err(err(e, format!("{against} values cannot be ordered")));
            }
            Ok(())
        };
        match t {
            Test::Any => Ok(()),
            Test::Equals(e) => check_cmp(self, e, false),
            Test::Compare(op, e) => check_cmp(self, e, !matches!(op, BinOp::Eq | BinOp::Ne)),
            Test::Range { low, high, .. } => {
                check_cmp(self, low, true)?;
                check_cmp(self, high, true)
            }
        }
    }

    fn item_field(&mut self, c: &str, f: &str, e: &Expr) -> Result<Type, EngineError> {
        if let Some(t) = self.m.collections.get(c).and_then(|fs| fs.get(f)) {
            return Ok(t.clone());
        }
        if self.m.item_values.get(c).is_some_and(|v| v.contains_key(f)) {
            let node = NodeRef::Item(c.to_string(), f.to_string());
            self.visit(&Key::Node(node.clone())).map_err(|x| if x.span.is_none() { x.at_span(e.span) } else { x })?;
            return Ok(self.types.get(&node).cloned().unwrap_or(Type::Any));
        }
        Err(err(e, format!("{c} has no field or value named \"{f}\"")))
    }

    fn name(&mut self, n: &str, e: &Expr, scope: &Scope) -> Result<Type, EngineError> {
        if let Some((_, t)) = scope.locals.iter().rev().find(|(k, _)| k == n) {
            return Ok(t.clone());
        }
        if let Some(c) = &scope.collection {
            let c = c.clone();
            let has = self.m.collections.get(&c).is_some_and(|f| f.contains_key(n)) || self.m.item_values.get(&c).is_some_and(|v| v.contains_key(n));
            if has {
                return self.item_field(&c, n, e);
            }
        }
        if let Some(p) = self.m.params.get(n) {
            return Ok(p.ty.clone());
        }
        if scope.pure {
            return Err(err(e, format!("\"{n}\" is not available here: tables and functions can only use their own arguments, parameters, tables and functions")));
        }
        if self.m.values.contains_key(n) {
            let node = NodeRef::Value(n.to_string());
            self.visit(&Key::Node(node.clone())).map_err(|x| if x.span.is_none() { x.at_span(e.span) } else { x })?;
            return Ok(self.types.get(&node).cloned().unwrap_or(Type::Any));
        }
        if self.m.item_values.contains_key(n) {
            return Ok(Type::List(Box::new(Type::Item(n.to_string()))));
        }
        if let Some(t) = self.m.inputs.get(n) {
            return Ok(t.clone());
        }
        Err(err(e, format!("unknown name \"{n}\"")))
    }

    fn elem(&self, t: &Type, e: &Expr) -> Result<Type, EngineError> {
        match t {
            Type::List(x) => Ok((**x).clone()),
            Type::Null | Type::Any => Ok(Type::Any),
            other => Err(err(e, format!("expected a list, found {other}"))),
        }
    }

    fn lambda(&mut self, e: &Expr, params: &[Type], scope: &Scope, what: &str) -> Result<Type, EngineError> {
        let ExprKind::Lambda(names, body) = &e.kind else {
            return Err(err(e, format!("{what} needs a function here, like x => x.amount")));
        };
        if names.len() > params.len() || names.is_empty() {
            return Err(err(e, format!("{what}: this function takes {} argument(s)", params.len())));
        }
        let mut inner = scope.clone();
        for (n, t) in names.iter().zip(params) {
            inner.locals.push((n.clone(), t.clone()));
        }
        self.expr(body, &inner)
    }

    fn want(&self, e: &Expr, t: &Type, ok: impl Fn(&Type) -> bool, what: &str) -> Result<(), EngineError> {
        if ok(t) || t.is_open() {
            Ok(())
        } else {
            Err(err(e, format!("expected {what}, found {t}")))
        }
    }

    fn expr(&mut self, e: &Expr, scope: &Scope) -> Result<Type, EngineError> {
        match &e.kind {
            ExprKind::Num(_) => Ok(Type::Number),
            ExprKind::Text(_) => Ok(Type::Text),
            ExprKind::Bool(_) => Ok(Type::Bool),
            ExprKind::Null => Ok(Type::Null),
            ExprKind::Name(n) => self.name(n, e, scope),
            ExprKind::Field(base, f) => {
                let bt = self.expr(base, scope)?;
                match bt {
                    Type::Record(fields) => fields.get(f).cloned().ok_or_else(|| err(e, format!("the record has no field \"{f}\" (it has {})", fields.keys().cloned().collect::<Vec<_>>().join(", ")))),
                    Type::Item(c) => self.item_field(&c, f, e),
                    Type::Null | Type::Any => Ok(Type::Any),
                    other => Err(err(e, format!("{other} has no fields"))),
                }
            }
            ExprKind::List(items) => {
                let mut t = Type::Any;
                for it in items {
                    let it_t = self.expr(it, scope)?;
                    t = unify(&t, &it_t).ok_or_else(|| err(it, format!("a list cannot mix {t} and {it_t}")))?;
                }
                Ok(Type::List(Box::new(t)))
            }
            ExprKind::Record(fields) => {
                let mut out = BTreeMap::new();
                for (k, v) in fields {
                    out.insert(k.clone(), self.expr(v, scope)?);
                }
                Ok(Type::Record(out))
            }
            ExprKind::Neg(x) => {
                let t = self.expr(x, scope)?;
                self.want(x, &t, |t| matches!(t, Type::Number | Type::Money), "a number or money")?;
                Ok(t)
            }
            ExprKind::Not(x) => {
                let t = self.expr(x, scope)?;
                self.want(x, &t, |t| *t == Type::Bool, "yes/no")?;
                Ok(Type::Bool)
            }
            ExprKind::Lambda(..) => Err(err(e, "a function like x => ... can only be an argument of MAP, FILTER, SUM, SORT and similar")),
            ExprKind::Bin(op, l, r) => {
                let lt = self.expr(l, scope)?;
                let rt = self.expr(r, scope)?;
                self.binary(*op, &lt, &rt, e)
            }
            ExprKind::Call(name, args) => self.call(name, args, e, scope),
        }
    }

    fn binary(&self, op: BinOp, lt: &Type, rt: &Type, e: &Expr) -> Result<Type, EngineError> {
        use Type::*;
        let open = |t: &Type| t.is_open();
        let bad = || err(e, format!("cannot use {} between {lt} and {rt}", op.symbol()));
        match op {
            BinOp::And | BinOp::Or => {
                if (matches!(lt, Bool) || open(lt)) && (matches!(rt, Bool) || open(rt)) {
                    Ok(Bool)
                } else {
                    Err(bad())
                }
            }
            BinOp::Concat => Ok(Text),
            BinOp::Eq | BinOp::Ne => {
                if unify(lt, rt).is_some() {
                    Ok(Bool)
                } else {
                    Err(bad())
                }
            }
            BinOp::Lt | BinOp::Le | BinOp::Gt | BinOp::Ge => match unify(lt, rt) {
                Some(Number | Money | Date | Text | Null | Any) => Ok(Bool),
                _ => Err(bad()),
            },
            BinOp::Add | BinOp::Sub => match (lt, rt) {
                (Number, Number) => Ok(Number),
                (Money, Money) => Ok(Money),
                (x, y) if open(x) && is_numeric(y) => Ok(y.clone()),
                (x, y) if open(y) && is_numeric(x) => Ok(x.clone()),
                _ => Err(bad()),
            },
            BinOp::Mul => match (lt, rt) {
                (Number, Number) => Ok(Number),
                (Money, Number) | (Number, Money) => Ok(Money),
                (Money, Money) => Err(err(e, "money times money has no meaning; multiply money by a number")),
                (x, y) if open(x) && is_numeric(y) => Ok(if *y == Money { Money } else { Any }),
                (x, y) if open(y) && is_numeric(x) => Ok(if *x == Money { Money } else { Any }),
                _ => Err(bad()),
            },
            BinOp::Div => match (lt, rt) {
                (Number, Number) => Ok(Number),
                (Money, Number) => Ok(Money),
                (Money, Money) => Ok(Number),
                (Number, Money) => Err(err(e, "a number divided by money has no meaning")),
                (x, y) if (open(x) || open(y)) && is_numeric(x) && is_numeric(y) => Ok(Any),
                _ => Err(bad()),
            },
        }
    }

    fn call(&mut self, name: &str, args: &[Expr], e: &Expr, scope: &Scope) -> Result<Type, EngineError> {
        let m = self.m;
        if let Some(t) = m.tables.get(name) {
            self.arity(e, name, args, t.params.len(), t.params.len())?;
            for (a, (pn, pt)) in args.iter().zip(&t.params) {
                let at = self.expr(a, scope)?;
                if unify(&at, pt).is_none() {
                    return Err(err(a, format!("{name}: argument \"{pn}\" must be {pt}, found {at}")));
                }
            }
            self.visit(&Key::Table(name.to_string())).map_err(|x| if x.span.is_none() { x.at_span(e.span) } else { x })?;
            let outs = self.table_types.get(name).cloned().unwrap_or_default();
            let rec = Type::Record(t.outputs.iter().cloned().zip(outs).collect());
            return Ok(if t.collect { Type::List(Box::new(rec)) } else { rec });
        }
        if let Some(f) = m.functions.get(name) {
            self.arity(e, name, args, f.params.len(), f.params.len())?;
            for (a, (pn, pt)) in args.iter().zip(&f.params) {
                let at = self.expr(a, scope)?;
                if unify(&at, pt).is_none() {
                    return Err(err(a, format!("{name}: argument \"{pn}\" must be {pt}, found {at}")));
                }
            }
            self.visit(&Key::Func(name.to_string())).map_err(|x| if x.span.is_none() { x.at_span(e.span) } else { x })?;
            return Ok(self.func_types.get(name).cloned().unwrap_or(Type::Any));
        }
        let up = name.to_ascii_uppercase();
        if !BUILTINS.contains(&up.as_str()) {
            return Err(err(e, format!("unknown function \"{name}\"")));
        }
        self.builtin(&up, args, e, scope)
    }

    fn arity(&self, e: &Expr, name: &str, args: &[Expr], min: usize, max: usize) -> Result<(), EngineError> {
        if args.len() < min || args.len() > max {
            let want = if min == max { format!("{min}") } else if max == usize::MAX { format!("at least {min}") } else { format!("{min} to {max}") };
            return Err(err(e, format!("{name} takes {want} argument(s), {} given", args.len())));
        }
        Ok(())
    }

    fn builtin(&mut self, f: &str, args: &[Expr], e: &Expr, s: &Scope) -> Result<Type, EngineError> {
        use Type::*;
        let num_or_money = |t: &Type| matches!(t, Number | Money);
        macro_rules! t {
            ($i:expr) => {
                self.expr(&args[$i], s)?
            };
        }
        match f {
            "IF" => {
                self.arity(e, f, args, 3, 3)?;
                let c = t!(0);
                self.want(&args[0], &c, |t| *t == Bool, "yes/no")?;
                let (a, b) = (t!(1), t!(2));
                unify(&a, &b).ok_or_else(|| err(e, format!("IF gives {a} in one branch and {b} in the other")))
            }
            "COALESCE" => {
                self.arity(e, f, args, 1, usize::MAX)?;
                let mut acc = Null;
                for a in args {
                    let at = self.expr(a, s)?;
                    acc = unify(&acc, &at).ok_or_else(|| err(a, format!("COALESCE mixes {acc} and {at}")))?;
                }
                Ok(acc)
            }
            "ISBLANK" => {
                self.arity(e, f, args, 1, 1)?;
                t!(0);
                Ok(Bool)
            }
            "ERROR" => {
                self.arity(e, f, args, 1, 1)?;
                t!(0);
                Ok(Any)
            }
            "ROUND" => {
                self.arity(e, f, args, 2, 3)?;
                let x = t!(0);
                self.want(&args[0], &x, num_or_money, "a number or money")?;
                let inc = t!(1);
                self.want(&args[1], &inc, |t| *t == Number, "a number (the increment, e.g. 0.01)")?;
                if args.len() == 3 {
                    let m = t!(2);
                    self.want(&args[2], &m, |t| *t == Text, "a rounding mode")?;
                    if let ExprKind::Text(mode) = &args[2].kind {
                        if crate::number::RoundingMode::parse(mode).is_none() {
                            return Err(err(&args[2], format!("unknown rounding mode \"{mode}\"; use one of {}", crate::number::RoundingMode::NAMES.join(", "))));
                        }
                    }
                }
                Ok(x)
            }
            "ABS" => {
                self.arity(e, f, args, 1, 1)?;
                let x = t!(0);
                self.want(&args[0], &x, num_or_money, "a number or money")?;
                Ok(x)
            }
            "MIN" | "MAX" => {
                self.arity(e, f, args, 1, usize::MAX)?;
                let ordered = |t: &Type| matches!(t, Number | Money | Date);
                if args.len() == 1 {
                    let lt = t!(0);
                    let el = self.elem(&lt, &args[0])?;
                    self.want(&args[0], &el, ordered, "a list of numbers, money or dates")?;
                    return Ok(el);
                }
                let mut acc = Null;
                for a in args {
                    let at = self.expr(a, s)?;
                    acc = unify(&acc, &at).ok_or_else(|| err(a, format!("{f} mixes {acc} and {at}")))?;
                }
                self.want(e, &acc, ordered, "numbers, money or dates")?;
                Ok(acc)
            }
            "CLAMP" => {
                self.arity(e, f, args, 3, 3)?;
                let mut acc = Null;
                for a in args {
                    let at = self.expr(a, s)?;
                    acc = unify(&acc, &at).ok_or_else(|| err(a, format!("CLAMP mixes {acc} and {at}")))?;
                }
                self.want(e, &acc, num_or_money, "numbers or money")?;
                Ok(acc)
            }
            "SUM" | "AVERAGE" => {
                self.arity(e, f, args, 1, 2)?;
                let lt = t!(0);
                let el = self.elem(&lt, &args[0])?;
                let vt = if args.len() == 2 { self.lambda(&args[1], &[el, Number], s, f)? } else { el };
                self.want(e, &vt, num_or_money, "numbers or money to add up")?;
                if vt == Money {
                    e.hint.set(1);
                }
                Ok(if vt.is_open() { Any } else { vt })
            }
            "COUNT" => {
                self.arity(e, f, args, 1, 2)?;
                let lt = t!(0);
                let el = self.elem(&lt, &args[0])?;
                if args.len() == 2 {
                    let c = self.lambda(&args[1], &[el, Number], s, f)?;
                    self.want(&args[1], &c, |t| *t == Bool, "a yes/no condition")?;
                }
                Ok(Number)
            }
            "MAP" => {
                self.arity(e, f, args, 2, 2)?;
                let lt = t!(0);
                let el = self.elem(&lt, &args[0])?;
                Ok(List(Box::new(self.lambda(&args[1], &[el, Number], s, f)?)))
            }
            "FILTER" => {
                self.arity(e, f, args, 2, 2)?;
                let lt = t!(0);
                let el = self.elem(&lt, &args[0])?;
                let c = self.lambda(&args[1], &[el.clone(), Number], s, f)?;
                self.want(&args[1], &c, |t| *t == Bool, "a yes/no condition")?;
                Ok(List(Box::new(el)))
            }
            "FIRST" | "LAST" => {
                self.arity(e, f, args, 1, 2)?;
                let lt = t!(0);
                let el = self.elem(&lt, &args[0])?;
                if args.len() == 2 {
                    let c = self.lambda(&args[1], &[el.clone(), Number], s, f)?;
                    self.want(&args[1], &c, |t| *t == Bool, "a yes/no condition")?;
                }
                Ok(el)
            }
            "AT" => {
                self.arity(e, f, args, 2, 2)?;
                let lt = t!(0);
                let el = self.elem(&lt, &args[0])?;
                let i = t!(1);
                self.want(&args[1], &i, |t| *t == Number, "a position number")?;
                Ok(el)
            }
            "SORT" => {
                self.arity(e, f, args, 2, 3)?;
                let lt = t!(0);
                let el = self.elem(&lt, &args[0])?;
                let k = self.lambda(&args[1], &[el.clone(), Number], s, f)?;
                self.want(&args[1], &k, |t| matches!(t, Number | Money | Date | Text), "a sort key (number, money, date or text)")?;
                if args.len() == 3 {
                    let d = t!(2);
                    self.want(&args[2], &d, |t| *t == Text, "\"asc\" or \"desc\"")?;
                    if let ExprKind::Text(dir) = &args[2].kind {
                        if dir != "asc" && dir != "desc" {
                            return Err(err(&args[2], "the direction must be \"asc\" or \"desc\""));
                        }
                    }
                }
                Ok(List(Box::new(el)))
            }
            "UNIQUE" => {
                self.arity(e, f, args, 1, 1)?;
                let lt = t!(0);
                let el = self.elem(&lt, &args[0])?;
                self.want(&args[0], &el, |t| matches!(t, Number | Money | Date | Text | Bool), "a list of simple values")?;
                Ok(List(Box::new(el)))
            }
            "CONTAINS" => {
                self.arity(e, f, args, 2, 2)?;
                let lt = t!(0);
                let el = self.elem(&lt, &args[0])?;
                let v = t!(1);
                if unify(&el, &v).is_none() {
                    return Err(err(&args[1], format!("the list holds {el}, not {v}")));
                }
                Ok(Bool)
            }
            "REDUCE" => {
                self.arity(e, f, args, 3, 3)?;
                let lt = t!(0);
                let el = self.elem(&lt, &args[0])?;
                let init = t!(1);
                // Two passes: the accumulator's full type is known only after one step (e.g. [] becomes a list of records).
                let first = self.lambda(&args[2], &[init.clone(), el.clone(), Number], s, f)?;
                let acc = unify(&init, &first).ok_or_else(|| err(&args[2], format!("REDUCE starts with {init} but the step gives {first}")))?;
                let body = self.lambda(&args[2], &[acc.clone(), el, Number], s, f)?;
                unify(&acc, &body).ok_or_else(|| err(&args[2], format!("REDUCE starts with {acc} but the step gives {body}")))
            }
            "APPEND" => {
                self.arity(e, f, args, 2, 2)?;
                let lt = t!(0);
                let el = self.elem(&lt, &args[0])?;
                let it = t!(1);
                Ok(List(Box::new(unify(&el, &it).ok_or_else(|| err(&args[1], format!("the list holds {el}, not {it}")))?)))
            }
            "ALLOCATE" => {
                self.arity(e, f, args, 3, 3)?;
                let total = t!(0);
                self.want(&args[0], &total, num_or_money, "a number or money to allocate")?;
                let wt = t!(1);
                let we = self.elem(&wt, &args[1])?;
                self.want(&args[1], &we, |t| *t == Number, "a list of number weights")?;
                let u = t!(2);
                self.want(&args[2], &u, |t| *t == Number, "a number (the smallest unit, e.g. 0.01)")?;
                Ok(List(Box::new(total)))
            }
            "SPLITBANDS" | "BANDS" => {
                self.arity(e, f, args, if f == "BANDS" { 3 } else { 2 }, if f == "BANDS" { 3 } else { 2 })?;
                let amount = t!(0);
                self.want(&args[0], &amount, num_or_money, "a number or money")?;
                let lt = t!(1);
                let le = self.elem(&lt, &args[1])?;
                if unify(&amount, &le).is_none() {
                    return Err(err(&args[1], format!("band limits must be {amount} (or empty for the last band), found {le}")));
                }
                if f == "BANDS" {
                    let rt = t!(2);
                    let re = self.elem(&rt, &args[2])?;
                    self.want(&args[2], &re, |t| *t == Number, "a list of rates")?;
                    return Ok(amount);
                }
                Ok(List(Box::new(amount)))
            }
            "CONSUME" => {
                self.arity(e, f, args, 3, 3)?;
                let lt = t!(0);
                let el = self.elem(&lt, &args[0])?;
                let q = t!(1);
                self.want(&args[1], &q, num_or_money, "a quantity (number or money)")?;
                let per = self.lambda(&args[2], &[el, Number], s, f)?;
                if unify(&q, &per).is_none() {
                    return Err(err(&args[2], format!("each lot must give {q}, found {per}")));
                }
                Ok(List(Box::new(q)))
            }
            "PRORATE" => {
                self.arity(e, f, args, 3, 3)?;
                let a = t!(0);
                self.want(&args[0], &a, num_or_money, "a number or money")?;
                for a in &args[1..3] {
                    let x = self.expr(a, s)?;
                    self.want(a, &x, |t| *t == Number, "a number")?;
                }
                Ok(a)
            }
            "MONEY" => {
                self.arity(e, f, args, 2, 2)?;
                let a = t!(0);
                self.want(&args[0], &a, |t| *t == Number, "a number")?;
                let c = t!(1);
                self.want(&args[1], &c, |t| *t == Text, "a currency code")?;
                Ok(Money)
            }
            "AMOUNT" | "CURRENCY" => {
                self.arity(e, f, args, 1, 1)?;
                let a = t!(0);
                self.want(&args[0], &a, |t| *t == Money, "money")?;
                Ok(if f == "AMOUNT" { Number } else { Text })
            }
            "TEXT" => {
                self.arity(e, f, args, 1, 1)?;
                t!(0);
                Ok(Text)
            }
            "DATE" => {
                self.arity(e, f, args, 1, 3)?;
                if args.len() == 1 {
                    let a = t!(0);
                    self.want(&args[0], &a, |t| *t == Text, "text like \"2026-01-31\"")?;
                } else {
                    self.arity(e, f, args, 3, 3)?;
                    for a in args {
                        let x = self.expr(a, s)?;
                        self.want(a, &x, |t| *t == Number, "a number")?;
                    }
                }
                Ok(Date)
            }
            "YEAR" | "MONTH" | "DAY" => {
                self.arity(e, f, args, 1, 1)?;
                let a = t!(0);
                self.want(&args[0], &a, |t| *t == Date, "a date")?;
                Ok(Number)
            }
            "DAYS" => {
                self.arity(e, f, args, 2, 2)?;
                for a in args {
                    let x = self.expr(a, s)?;
                    self.want(a, &x, |t| *t == Date, "a date")?;
                }
                Ok(Number)
            }
            "ADDDAYS" | "EDATE" | "EOMONTH" => {
                self.arity(e, f, args, 2, 2)?;
                let a = t!(0);
                self.want(&args[0], &a, |t| *t == Date, "a date")?;
                let n = t!(1);
                self.want(&args[1], &n, |t| *t == Number, "a whole number")?;
                Ok(Date)
            }
            "POSITION" => {
                self.arity(e, f, args, 0, 0)?;
                if s.collection.is_none() {
                    return Err(err(e, "POSITION() only works in a value computed for each item of a collection"));
                }
                Ok(Number)
            }
            _ => Err(err(e, format!("unknown function \"{f}\""))),
        }
    }
}

/// Parse and type-check a model. On success the model is ready to evaluate.
pub fn compile(j: &Json) -> Result<Model, Vec<EngineError>> {
    let mut m = Model::parse(j)?;
    let checked = Checker::new(&m).run();
    if !checked.diagnostics.is_empty() {
        return Err(checked.diagnostics);
    }
    m.order = checked.order;
    m.types = checked.types;
    m.table_types = checked.table_types;
    m.func_types = checked.func_types;
    Ok(m)
}
