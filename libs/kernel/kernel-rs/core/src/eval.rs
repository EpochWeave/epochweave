//! Running a compiled model: values in dependency order, per-item values, decision tables,
//! functions, checks, a step budget and an optional trace of every value.

use std::cmp::Ordering;
use std::collections::{BTreeMap, HashMap};
use std::rc::Rc;

use serde_json::{json, Value as Json};

use crate::error::EngineError;
use crate::model::{Model, NodeRef};
use crate::number::{allocate, Num, RoundingMode};
use crate::syntax::{BinOp, Expr, ExprKind, Test};
use crate::value::{civil_from_days, days_in_month, decode, encode, format_date, make_date, parse_date, Value};

pub const MAX_LIST: usize = 100_000;
pub const DEFAULT_MAX_STEPS: u64 = 50_000_000;

pub struct Options {
    pub as_of: Option<i64>,
    pub trace: bool,
    pub max_steps: u64,
    /// Report every failed check (and keep the outputs) instead of stopping at the first.
    pub all_checks: bool,
}

impl Default for Options {
    fn default() -> Self {
        Options { as_of: None, trace: false, max_steps: DEFAULT_MAX_STEPS, all_checks: false }
    }
}

pub struct Outcome {
    pub outputs: serde_json::Map<String, Json>,
    pub trace: Vec<Json>,
    pub steps: u64,
    /// Failed checks, in model order, when `all_checks` is set.
    pub failed_checks: Vec<EngineError>,
}

type Item = Rc<BTreeMap<String, Value>>;

struct Run<'m> {
    m: &'m Model,
    opts: &'m Options,
    inputs: BTreeMap<String, Value>,
    values: HashMap<String, Value>,
    items: HashMap<String, Vec<Item>>,
    params: HashMap<String, Value>,
    steps: u64,
}

#[derive(Clone)]
struct Frame {
    locals: Vec<(String, Value)>,
    item: Option<(Rc<str>, usize)>,
}

impl Frame {
    fn top() -> Frame {
        Frame { locals: Vec::new(), item: None }
    }
}

fn ev(e: &Expr, msg: impl Into<String>) -> EngineError {
    EngineError::eval(msg).at_span(e.span)
}

fn as_bool(v: &Value, e: &Expr) -> Result<bool, EngineError> {
    match v {
        Value::Bool(b) => Ok(*b),
        Value::Null => Err(ev(e, "a yes/no value is empty")),
        other => Err(ev(e, format!("expected yes/no, found {}", other.kind()))),
    }
}

fn as_num(v: &Value, e: &Expr) -> Result<Num, EngineError> {
    match v {
        Value::Number(n) => Ok(n.clone()),
        Value::Null => Err(ev(e, "a number is empty; use COALESCE to give a default")),
        other => Err(ev(e, format!("expected a number, found {}", other.kind()))),
    }
}


fn as_date(v: &Value, e: &Expr) -> Result<i64, EngineError> {
    match v {
        Value::Date(d) => Ok(*d),
        Value::Null => Err(ev(e, "a date is empty")),
        other => Err(ev(e, format!("expected a date, found {}", other.kind()))),
    }
}

fn whole(n: &Num, e: &Expr, what: &str) -> Result<i64, EngineError> {
    match n.to_i64() {
        Some(v) if v.abs() <= 1_000_000_000 => Ok(v),
        _ => Err(ev(e, format!("{what} must be a whole number"))),
    }
}

/// Combine two money currencies; a currency-less zero adopts the other one.
fn merge_currency(a: &Value, b: &Value, e: &Expr) -> Result<Option<Rc<str>>, EngineError> {
    match (a, b) {
        (Value::Money(_, ca), Value::Money(_, cb)) => match (ca, cb) {
            (Some(p), Some(q)) if p != q => Err(ev(e, format!("cannot combine {p} with {q}"))),
            (Some(p), _) => Ok(Some(p.clone())),
            (None, q) => Ok(q.clone()),
        },
        _ => Ok(None),
    }
}

/// Order two values of the same kind.
fn order(a: &Value, b: &Value, e: &Expr) -> Result<Ordering, EngineError> {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => x.compare(y),
        (Value::Money(x, _), Value::Money(y, _)) => {
            merge_currency(a, b, e)?;
            x.compare(y)
        }
        (Value::Date(x), Value::Date(y)) => Ok(x.cmp(y)),
        (Value::Text(x), Value::Text(y)) => Ok(x.cmp(y)),
        (Value::Null, _) | (_, Value::Null) => Err(ev(e, "cannot compare an empty value")),
        (x, y) => Err(ev(e, format!("cannot compare {} with {}", x.kind(), y.kind()))),
    }
}

fn equal(a: &Value, b: &Value, e: &Expr) -> Result<bool, EngineError> {
    Ok(match (a, b) {
        (Value::Null, Value::Null) => true,
        (Value::Null, _) | (_, Value::Null) => false,
        (Value::Number(_), _) | (Value::Money(..), _) | (Value::Date(_), _) | (Value::Text(_), _) => order(a, b, e)? == Ordering::Equal,
        (Value::Bool(x), Value::Bool(y)) => x == y,
        (Value::List(x), Value::List(y)) => {
            if x.len() != y.len() {
                return Ok(false);
            }
            for (p, q) in x.iter().zip(y.iter()) {
                if !equal(p, q, e)? {
                    return Ok(false);
                }
            }
            true
        }
        (Value::Record(x), Value::Record(y)) => {
            if x.len() != y.len() {
                return Ok(false);
            }
            for (k, p) in x.iter() {
                match y.get(k) {
                    Some(q) if equal(p, q, e)? => {}
                    _ => return Ok(false),
                }
            }
            true
        }
        _ => false,
    })
}

fn display(v: &Value) -> String {
    match v {
        Value::Null => String::new(),
        Value::Number(n) => n.to_string(),
        Value::Money(n, c) => match c {
            Some(c) => format!("{c} {n}"),
            None => n.to_string(),
        },
        Value::Bool(b) => if *b { "TRUE" } else { "FALSE" }.to_string(),
        Value::Text(s) => s.to_string(),
        Value::Date(d) => format_date(*d),
        Value::List(_) | Value::Record(_) => encode(v).to_string(),
    }
}

/// The numeric part of a number or money value, and a function to rebuild the same kind.
/// `None` for a plain number; `Some(currency)` for money.
type Kind = Option<Option<Rc<str>>>;

fn amount(v: &Value, e: &Expr) -> Result<(Num, Kind), EngineError> {
    match v {
        Value::Number(n) => Ok((n.clone(), None)),
        Value::Money(n, c) => Ok((n.clone(), Some(c.clone()))),
        Value::Null => Err(ev(e, "a number or money value is empty; use COALESCE to give a default")),
        other => Err(ev(e, format!("expected a number or money, found {}", other.kind()))),
    }
}

fn rebuild(n: Num, kind: &Kind) -> Value {
    match kind {
        None => Value::Number(n),
        Some(c) => Value::Money(n, c.clone()),
    }
}

impl<'m> Run<'m> {
    fn step(&mut self, e: &Expr) -> Result<(), EngineError> {
        self.steps += 1;
        if self.steps > self.opts.max_steps {
            return Err(EngineError::limit(format!("the calculation took more than {} steps and was stopped", self.opts.max_steps)).at_span(e.span));
        }
        Ok(())
    }

    fn param(&mut self, name: &str, e: &Expr) -> Result<Value, EngineError> {
        if let Some(v) = self.params.get(name) {
            return Ok(v.clone());
        }
        let p = &self.m.params[name];
        let Some(as_of) = self.opts.as_of else {
            return Err(ev(e, format!("\"{name}\" has dated versions; give the calculation an asOf date")));
        };
        let v = p
            .versions
            .iter()
            .rev()
            .find(|(from, _)| *from <= as_of)
            .map(|(_, v)| v.clone())
            .ok_or_else(|| ev(e, format!("no version of \"{name}\" is in force on {}", format_date(as_of))))?;
        self.params.insert(name.to_string(), v.clone());
        Ok(v)
    }

    fn collection_list(&self, c: &str) -> Value {
        Value::list(self.items.get(c).map(|items| items.iter().map(|r| Value::Record(r.clone())).collect()).unwrap_or_default())
    }

    fn name(&mut self, n: &str, e: &Expr, fr: &Frame) -> Result<Value, EngineError> {
        if let Some((_, v)) = fr.locals.iter().rev().find(|(k, _)| k == n) {
            return Ok(v.clone());
        }
        if let Some((c, i)) = &fr.item {
            if let Some(v) = self.items.get(c.as_ref()).and_then(|items| items[*i].get(n)) {
                return Ok(v.clone());
            }
            if self.m.collections.get(c.as_ref()).is_some_and(|f| f.contains_key(n)) || self.m.item_values.get(c.as_ref()).is_some_and(|v| v.contains_key(n)) {
                return Err(ev(e, format!("\"{n}\" is not available yet (internal ordering error)")));
            }
        }
        if self.m.params.contains_key(n) {
            return self.param(n, e);
        }
        if let Some(v) = self.values.get(n) {
            return Ok(v.clone());
        }
        if self.m.item_values.contains_key(n) {
            return Ok(self.collection_list(n));
        }
        if let Some(v) = self.inputs.get(n) {
            return Ok(v.clone());
        }
        Err(ev(e, format!("\"{n}\" has no value (internal ordering error)")))
    }

    fn apply(&mut self, lambda: &Expr, args: &[Value], fr: &Frame) -> Result<Value, EngineError> {
        let ExprKind::Lambda(names, body) = &lambda.kind else {
            return Err(ev(lambda, "expected a function"));
        };
        let mut inner = fr.clone();
        for (n, v) in names.iter().zip(args) {
            inner.locals.push((n.clone(), v.clone()));
        }
        self.eval(body, &inner)
    }

    fn eval(&mut self, e: &Expr, fr: &Frame) -> Result<Value, EngineError> {
        self.step(e)?;
        match &e.kind {
            ExprKind::Num(n) => Ok(Value::Number(n.clone())),
            ExprKind::Text(s) => Ok(Value::text(s)),
            ExprKind::Bool(b) => Ok(Value::Bool(*b)),
            ExprKind::Null => Ok(Value::Null),
            ExprKind::Name(n) => self.name(n, e, fr),
            ExprKind::Field(base, f) => match self.eval(base, fr)? {
                Value::Record(r) => Ok(r.get(f).cloned().unwrap_or(Value::Null)),
                Value::Null => Ok(Value::Null),
                other => Err(ev(e, format!("{} has no fields", other.kind()))),
            },
            ExprKind::List(items) => {
                let mut out = Vec::with_capacity(items.len());
                for it in items {
                    out.push(self.eval(it, fr)?);
                }
                Ok(Value::list(out))
            }
            ExprKind::Record(fields) => {
                let mut out = BTreeMap::new();
                for (k, v) in fields {
                    out.insert(k.clone(), self.eval(v, fr)?);
                }
                Ok(Value::Record(Rc::new(out)))
            }
            ExprKind::Neg(x) => {
                let v = self.eval(x, fr)?;
                let (n, kind) = amount(&v, x)?;
                Ok(rebuild(n.neg()?, &kind))
            }
            ExprKind::Not(x) => Ok(Value::Bool(!as_bool(&self.eval(x, fr)?, x)?)),
            ExprKind::Lambda(..) => Err(ev(e, "a function cannot be used as a value")),
            ExprKind::Bin(op, l, r) => self.binary(*op, l, r, e, fr),
            ExprKind::Call(name, args) => self.call(name, args, e, fr),
        }
        .map_err(|x| if x.span.is_none() { x.at_span(e.span) } else { x })
    }

    fn binary(&mut self, op: BinOp, l: &Expr, r: &Expr, e: &Expr, fr: &Frame) -> Result<Value, EngineError> {
        if matches!(op, BinOp::And | BinOp::Or) {
            let lv = as_bool(&self.eval(l, fr)?, l)?;
            if (op == BinOp::And && !lv) || (op == BinOp::Or && lv) {
                return Ok(Value::Bool(lv));
            }
            return Ok(Value::Bool(as_bool(&self.eval(r, fr)?, r)?));
        }
        let a = self.eval(l, fr)?;
        let b = self.eval(r, fr)?;
        Ok(match op {
            BinOp::Concat => Value::text(format!("{}{}", display(&a), display(&b))),
            BinOp::Eq => Value::Bool(equal(&a, &b, e)?),
            BinOp::Ne => Value::Bool(!equal(&a, &b, e)?),
            BinOp::Lt => Value::Bool(order(&a, &b, e)? == Ordering::Less),
            BinOp::Le => Value::Bool(order(&a, &b, e)? != Ordering::Greater),
            BinOp::Gt => Value::Bool(order(&a, &b, e)? == Ordering::Greater),
            BinOp::Ge => Value::Bool(order(&a, &b, e)? != Ordering::Less),
            BinOp::Add | BinOp::Sub => match (&a, &b) {
                (Value::Number(x), Value::Number(y)) => Value::Number(if op == BinOp::Add { x.add(y)? } else { x.sub(y)? }),
                (Value::Money(x, _), Value::Money(y, _)) => {
                    let c = merge_currency(&a, &b, e)?;
                    Value::Money(if op == BinOp::Add { x.add(y)? } else { x.sub(y)? }, c)
                }
                (Value::Null, _) | (_, Value::Null) => return Err(ev(e, "cannot add or subtract an empty value; use COALESCE")),
                _ => return Err(ev(e, format!("cannot {} {} and {}", if op == BinOp::Add { "add" } else { "subtract" }, a.kind(), b.kind()))),
            },
            BinOp::Mul => match (&a, &b) {
                (Value::Number(x), Value::Number(y)) => Value::Number(x.mul(y)?),
                (Value::Money(x, c), Value::Number(y)) | (Value::Number(y), Value::Money(x, c)) => Value::Money(x.mul(y)?, c.clone()),
                (Value::Null, _) | (_, Value::Null) => return Err(ev(e, "cannot multiply an empty value; use COALESCE")),
                _ => return Err(ev(e, format!("cannot multiply {} by {}", a.kind(), b.kind()))),
            },
            BinOp::Div => match (&a, &b) {
                (Value::Number(x), Value::Number(y)) => Value::Number(x.div(y)?),
                (Value::Money(x, c), Value::Number(y)) => Value::Money(x.div(y)?, c.clone()),
                (Value::Money(x, _), Value::Money(y, _)) => {
                    merge_currency(&a, &b, e)?;
                    Value::Number(x.div(y)?)
                }
                (Value::Null, _) | (_, Value::Null) => return Err(ev(e, "cannot divide an empty value; use COALESCE")),
                _ => return Err(ev(e, format!("cannot divide {} by {}", a.kind(), b.kind()))),
            },
            BinOp::And | BinOp::Or => unreachable!("handled above"),
        })
    }

    fn call(&mut self, name: &str, args: &[Expr], e: &Expr, fr: &Frame) -> Result<Value, EngineError> {
        if let Some(t) = self.m.tables.get(name) {
            let mut locals = Vec::with_capacity(t.params.len());
            for (a, (pn, _)) in args.iter().zip(&t.params) {
                locals.push((pn.clone(), self.eval(a, fr)?));
            }
            let tf = Frame { locals, item: None };
            let mut hits = Vec::new();
            'rows: for row in &t.rows {
                for (ci, cell) in row.when.iter().enumerate() {
                    let v = tf.locals[ci].1.clone();
                    let mut any = false;
                    for test in cell {
                        if self.test(test, &v, &tf)? {
                            any = true;
                            break;
                        }
                    }
                    if !any {
                        continue 'rows;
                    }
                }
                let mut rec = BTreeMap::new();
                for (out, f) in t.outputs.iter().zip(&row.then) {
                    rec.insert(out.clone(), self.eval(f, &tf)?);
                }
                hits.push(Value::Record(Rc::new(rec)));
                if !t.collect {
                    break;
                }
            }
            return Ok(if t.collect { Value::list(hits) } else { hits.into_iter().next().unwrap_or(Value::Null) });
        }
        if let Some(f) = self.m.functions.get(name) {
            let mut locals = Vec::with_capacity(f.params.len());
            for (a, (pn, _)) in args.iter().zip(&f.params) {
                locals.push((pn.clone(), self.eval(a, fr)?));
            }
            return self.eval(&f.body, &Frame { locals, item: None });
        }
        self.builtin(&name.to_ascii_uppercase(), args, e, fr)
    }

    fn test(&mut self, t: &Test, v: &Value, fr: &Frame) -> Result<bool, EngineError> {
        Ok(match t {
            Test::Any => true,
            Test::Equals(x) => {
                let w = self.eval(x, fr)?;
                equal(v, &w, x)?
            }
            Test::Compare(op, x) => {
                let w = self.eval(x, fr)?;
                if matches!(v, Value::Null) || matches!(w, Value::Null) {
                    return Ok(matches!(op, BinOp::Ne) != (matches!(v, Value::Null) && matches!(w, Value::Null)));
                }
                match op {
                    BinOp::Eq => equal(v, &w, x)?,
                    BinOp::Ne => !equal(v, &w, x)?,
                    BinOp::Lt => order(v, &w, x)? == Ordering::Less,
                    BinOp::Le => order(v, &w, x)? != Ordering::Greater,
                    BinOp::Gt => order(v, &w, x)? == Ordering::Greater,
                    BinOp::Ge => order(v, &w, x)? != Ordering::Less,
                    _ => false,
                }
            }
            Test::Range { low, low_inclusive, high, high_inclusive } => {
                if matches!(v, Value::Null) {
                    return Ok(false);
                }
                let lo = self.eval(low, fr)?;
                let hi = self.eval(high, fr)?;
                let a = order(v, &lo, low)?;
                let b = order(v, &hi, high)?;
                (a == Ordering::Greater || (*low_inclusive && a == Ordering::Equal)) && (b == Ordering::Less || (*high_inclusive && b == Ordering::Equal))
            }
        })
    }

    fn list_arg(&mut self, a: &Expr, fr: &Frame) -> Result<Rc<Vec<Value>>, EngineError> {
        match self.eval(a, fr)? {
            Value::List(l) => Ok(l),
            Value::Null => Ok(Rc::new(Vec::new())),
            other => Err(ev(a, format!("expected a list, found {}", other.kind()))),
        }
    }

    fn check_len(&self, n: usize, e: &Expr) -> Result<(), EngineError> {
        if n > MAX_LIST {
            return Err(EngineError::limit(format!("lists are limited to {MAX_LIST} items")).at_span(e.span));
        }
        Ok(())
    }

    fn builtin(&mut self, f: &str, a: &[Expr], e: &Expr, fr: &Frame) -> Result<Value, EngineError> {
        match f {
            "IF" => {
                let c = as_bool(&self.eval(&a[0], fr)?, &a[0])?;
                self.eval(if c { &a[1] } else { &a[2] }, fr)
            }
            "COALESCE" => {
                for x in a {
                    let v = self.eval(x, fr)?;
                    if !matches!(v, Value::Null) {
                        return Ok(v);
                    }
                }
                Ok(Value::Null)
            }
            "ISBLANK" => Ok(Value::Bool(matches!(self.eval(&a[0], fr)?, Value::Null))),
            "ERROR" => {
                let msg = display(&self.eval(&a[0], fr)?);
                Err(ev(e, msg))
            }
            "ROUND" => {
                let v = self.eval(&a[0], fr)?;
                if matches!(v, Value::Null) {
                    return Ok(Value::Null);
                }
                let (n, kind) = amount(&v, &a[0])?;
                let inc = as_num(&self.eval(&a[1], fr)?, &a[1])?;
                let mode = if a.len() == 3 {
                    match self.eval(&a[2], fr)? {
                        Value::Text(s) => RoundingMode::parse(&s).ok_or_else(|| ev(&a[2], format!("unknown rounding mode \"{s}\"")))?,
                        other => return Err(ev(&a[2], format!("expected a rounding mode, found {}", other.kind()))),
                    }
                } else {
                    RoundingMode::HalfUp
                };
                Ok(rebuild(n.round_to(&inc, mode).map_err(|x| x.at_span(a[1].span))?, &kind))
            }
            "ABS" => {
                let v = self.eval(&a[0], fr)?;
                let (n, kind) = amount(&v, &a[0])?;
                Ok(rebuild(n.abs()?, &kind))
            }
            "MIN" | "MAX" => {
                let vals: Vec<Value> = if a.len() == 1 { self.list_arg(&a[0], fr)?.as_ref().clone() } else { a.iter().map(|x| self.eval(x, fr)).collect::<Result<_, _>>()? };
                let mut best: Option<Value> = None;
                for v in vals {
                    if matches!(v, Value::Null) {
                        continue;
                    }
                    best = Some(match best {
                        None => v,
                        Some(b) => {
                            let o = order(&v, &b, e)?;
                            if (f == "MIN" && o == Ordering::Less) || (f == "MAX" && o == Ordering::Greater) {
                                v
                            } else {
                                b
                            }
                        }
                    });
                }
                Ok(best.unwrap_or(Value::Null))
            }
            "CLAMP" => {
                let v = self.eval(&a[0], fr)?;
                let lo = self.eval(&a[1], fr)?;
                let hi = self.eval(&a[2], fr)?;
                let mut out = v;
                if !matches!(lo, Value::Null) && order(&out, &lo, &a[1])? == Ordering::Less {
                    out = lo;
                }
                if !matches!(hi, Value::Null) && order(&out, &hi, &a[2])? == Ordering::Greater {
                    out = hi;
                }
                Ok(out)
            }
            "SUM" | "AVERAGE" => {
                let list = self.list_arg(&a[0], fr)?;
                let mut acc: Option<Value> = None;
                let count = list.len();
                for (i, item) in list.iter().enumerate() {
                    let v = if a.len() == 2 { self.apply(&a[1], &[item.clone(), Value::Number(Num::int(i as i128 + 1))], fr)? } else { item.clone() };
                    if matches!(v, Value::Null) {
                        return Err(ev(e, format!("item {} is empty; use COALESCE inside the sum", i + 1)));
                    }
                    acc = Some(match acc {
                        None => {
                            amount(&v, e)?;
                            v
                        }
                        Some(prev) => match (&prev, &v) {
                            (Value::Number(x), Value::Number(y)) => Value::Number(x.add(y)?),
                            (Value::Money(x, _), Value::Money(y, _)) => Value::Money(x.add(y)?, merge_currency(&prev, &v, e)?),
                            _ => return Err(ev(e, format!("cannot add {} and {}", prev.kind(), v.kind()))),
                        },
                    });
                }
                if f == "AVERAGE" {
                    let total = acc.ok_or_else(|| ev(e, "AVERAGE of an empty list"))?;
                    let (n, kind) = amount(&total, e)?;
                    return Ok(rebuild(n.div(&Num::int(count as i128))?, &kind));
                }
                // The checker marks money sums; an empty one is a money zero with no currency yet.
                Ok(acc.unwrap_or_else(|| if e.hint.get() == 1 { Value::Money(Num::zero(), None) } else { Value::Number(Num::zero()) }))
            }
            "COUNT" => {
                let list = self.list_arg(&a[0], fr)?;
                if a.len() == 1 {
                    return Ok(Value::Number(Num::int(list.len() as i128)));
                }
                let mut n = 0i128;
                for (i, item) in list.iter().enumerate() {
                    if as_bool(&self.apply(&a[1], &[item.clone(), Value::Number(Num::int(i as i128 + 1))], fr)?, &a[1])? {
                        n += 1;
                    }
                }
                Ok(Value::Number(Num::int(n)))
            }
            "MAP" => {
                let list = self.list_arg(&a[0], fr)?;
                let mut out = Vec::with_capacity(list.len());
                for (i, item) in list.iter().enumerate() {
                    out.push(self.apply(&a[1], &[item.clone(), Value::Number(Num::int(i as i128 + 1))], fr)?);
                }
                Ok(Value::list(out))
            }
            "FILTER" => {
                let list = self.list_arg(&a[0], fr)?;
                let mut out = Vec::new();
                for (i, item) in list.iter().enumerate() {
                    if as_bool(&self.apply(&a[1], &[item.clone(), Value::Number(Num::int(i as i128 + 1))], fr)?, &a[1])? {
                        out.push(item.clone());
                    }
                }
                Ok(Value::list(out))
            }
            "FIRST" | "LAST" => {
                let list = self.list_arg(&a[0], fr)?;
                let idx: Vec<usize> = if f == "FIRST" { (0..list.len()).collect() } else { (0..list.len()).rev().collect() };
                for i in idx {
                    if a.len() == 1 || as_bool(&self.apply(&a[1], &[list[i].clone(), Value::Number(Num::int(i as i128 + 1))], fr)?, &a[1])? {
                        return Ok(list[i].clone());
                    }
                }
                Ok(Value::Null)
            }
            "AT" => {
                let list = self.list_arg(&a[0], fr)?;
                let i = whole(&as_num(&self.eval(&a[1], fr)?, &a[1])?, &a[1], "a position")?;
                if i < 1 || i as usize > list.len() {
                    return Err(ev(&a[1], format!("position {i} is outside the list (1 to {})", list.len())));
                }
                Ok(list[i as usize - 1].clone())
            }
            "SORT" => {
                let list = self.list_arg(&a[0], fr)?;
                let desc = if a.len() == 3 { matches!(self.eval(&a[2], fr)?, Value::Text(ref s) if s.as_ref() == "desc") } else { false };
                let mut keyed = Vec::with_capacity(list.len());
                for (i, item) in list.iter().enumerate() {
                    keyed.push((self.apply(&a[1], &[item.clone(), Value::Number(Num::int(i as i128 + 1))], fr)?, item.clone()));
                }
                let mut failure = None;
                keyed.sort_by(|x, y| {
                    let o = order(&x.0, &y.0, &a[1]).unwrap_or_else(|er| {
                        failure.get_or_insert(er);
                        Ordering::Equal
                    });
                    if desc {
                        o.reverse()
                    } else {
                        o
                    }
                });
                if let Some(er) = failure {
                    return Err(er);
                }
                Ok(Value::list(keyed.into_iter().map(|(_, v)| v).collect()))
            }
            "UNIQUE" => {
                let list = self.list_arg(&a[0], fr)?;
                let mut out: Vec<Value> = Vec::new();
                for v in list.iter() {
                    let mut seen = false;
                    for o in &out {
                        if equal(o, v, e)? {
                            seen = true;
                            break;
                        }
                    }
                    if !seen {
                        out.push(v.clone());
                    }
                }
                Ok(Value::list(out))
            }
            "CONTAINS" => {
                let list = self.list_arg(&a[0], fr)?;
                let v = self.eval(&a[1], fr)?;
                for x in list.iter() {
                    if equal(x, &v, e)? {
                        return Ok(Value::Bool(true));
                    }
                }
                Ok(Value::Bool(false))
            }
            "REDUCE" => {
                let list = self.list_arg(&a[0], fr)?;
                let mut acc = self.eval(&a[1], fr)?;
                for (i, item) in list.iter().enumerate() {
                    acc = self.apply(&a[2], &[acc, item.clone(), Value::Number(Num::int(i as i128 + 1))], fr)?;
                }
                Ok(acc)
            }
            "APPEND" => {
                let list = self.list_arg(&a[0], fr)?;
                let item = self.eval(&a[1], fr)?;
                let mut out = list.as_ref().clone();
                out.push(item);
                Ok(Value::list(out))
            }
            "ALLOCATE" => {
                let total = self.eval(&a[0], fr)?;
                let (t, kind) = amount(&total, &a[0])?;
                let weights: Vec<Num> = self.list_arg(&a[1], fr)?.iter().map(|w| as_num(w, &a[1])).collect::<Result<_, _>>()?;
                let unit = as_num(&self.eval(&a[2], fr)?, &a[2])?;
                let parts = allocate(&t, &weights, &unit).map_err(|x| x.at_span(e.span))?;
                Ok(Value::list(parts.into_iter().map(|p| rebuild(p, &kind)).collect()))
            }
            "SPLITBANDS" | "BANDS" => {
                let amt = self.eval(&a[0], fr)?;
                let (x, kind) = amount(&amt, &a[0])?;
                let limits = self.list_arg(&a[1], fr)?;
                let mut portions = Vec::with_capacity(limits.len());
                let mut prev = Num::zero();
                for (i, l) in limits.iter().enumerate() {
                    let upper = match l {
                        Value::Null => {
                            if i + 1 != limits.len() {
                                return Err(ev(&a[1], "only the last band may be open-ended (empty limit)"));
                            }
                            None
                        }
                        other => Some(amount(other, &a[1])?.0),
                    };
                    if let Some(u) = &upper {
                        if u.compare(&prev)? == Ordering::Less {
                            return Err(ev(&a[1], "band limits must not decrease"));
                        }
                    }
                    let top = match &upper {
                        Some(u) if x.compare(u)? == Ordering::Greater => u.clone(),
                        _ => x.clone(),
                    };
                    let part = if top.compare(&prev)? == Ordering::Greater { top.sub(&prev)? } else { Num::zero() };
                    portions.push(part);
                    if let Some(u) = upper {
                        prev = u;
                    }
                }
                if f == "SPLITBANDS" {
                    return Ok(Value::list(portions.into_iter().map(|p| rebuild(p, &kind)).collect()));
                }
                let rates = self.list_arg(&a[2], fr)?;
                if rates.len() != portions.len() {
                    return Err(ev(&a[2], format!("{} rates for {} bands", rates.len(), portions.len())));
                }
                let mut total = Num::zero();
                for (p, r) in portions.iter().zip(rates.iter()) {
                    total = total.add(&p.mul(&as_num(r, &a[2])?)?)?;
                }
                Ok(rebuild(total, &kind))
            }
            "CONSUME" => {
                let lots = self.list_arg(&a[0], fr)?;
                let need = self.eval(&a[1], fr)?;
                let (mut left, kind) = amount(&need, &a[1])?;
                if left.is_negative() {
                    return Err(ev(&a[1], "the quantity to consume must not be negative"));
                }
                let mut out = Vec::with_capacity(lots.len());
                for (i, lot) in lots.iter().enumerate() {
                    let avail_v = self.apply(&a[2], &[lot.clone(), Value::Number(Num::int(i as i128 + 1))], fr)?;
                    let (avail, _) = amount(&avail_v, &a[2])?;
                    let avail = if avail.is_negative() { Num::zero() } else { avail };
                    let take = if left.compare(&avail)? == Ordering::Less { left.clone() } else { avail };
                    left = left.sub(&take)?;
                    out.push(rebuild(take, &kind));
                }
                Ok(Value::list(out))
            }
            "PRORATE" => {
                let v = self.eval(&a[0], fr)?;
                let (x, kind) = amount(&v, &a[0])?;
                let part = as_num(&self.eval(&a[1], fr)?, &a[1])?;
                let whole_ = as_num(&self.eval(&a[2], fr)?, &a[2])?;
                Ok(rebuild(x.mul(&part)?.div(&whole_).map_err(|x| x.at_span(a[2].span))?, &kind))
            }
            "MONEY" => {
                let n = as_num(&self.eval(&a[0], fr)?, &a[0])?;
                let c = match self.eval(&a[1], fr)? {
                    Value::Text(s) => {
                        crate::value::check_currency(&s).map_err(|x| ev(&a[1], x.message))?;
                        s
                    }
                    other => return Err(ev(&a[1], format!("expected a currency code, found {}", other.kind()))),
                };
                Ok(Value::Money(n, Some(c)))
            }
            "AMOUNT" | "CURRENCY" => match self.eval(&a[0], fr)? {
                Value::Money(n, c) => Ok(if f == "AMOUNT" { Value::Number(n) } else { c.map(Value::Text).unwrap_or(Value::Null) }),
                Value::Null => Ok(Value::Null),
                other => Err(ev(&a[0], format!("expected money, found {}", other.kind()))),
            },
            "TEXT" => Ok(Value::text(display(&self.eval(&a[0], fr)?))),
            "DATE" => {
                if a.len() == 1 {
                    return match self.eval(&a[0], fr)? {
                        Value::Text(s) => Ok(Value::Date(parse_date(&s).map_err(|x| ev(&a[0], x.message))?)),
                        other => Err(ev(&a[0], format!("expected text like \"2026-01-31\", found {}", other.kind()))),
                    };
                }
                let y = whole(&as_num(&self.eval(&a[0], fr)?, &a[0])?, &a[0], "the year")?;
                let mo = whole(&as_num(&self.eval(&a[1], fr)?, &a[1])?, &a[1], "the month")?;
                let d = whole(&as_num(&self.eval(&a[2], fr)?, &a[2])?, &a[2], "the day")?;
                Ok(Value::Date(make_date(y, mo, d).map_err(|x| x.at_span(e.span))?))
            }
            "YEAR" | "MONTH" | "DAY" => {
                let (y, m, d) = civil_from_days(as_date(&self.eval(&a[0], fr)?, &a[0])?);
                Ok(Value::Number(Num::int(match f {
                    "YEAR" => y,
                    "MONTH" => m,
                    _ => d,
                } as i128)))
            }
            "DAYS" => {
                let s = as_date(&self.eval(&a[0], fr)?, &a[0])?;
                let t = as_date(&self.eval(&a[1], fr)?, &a[1])?;
                Ok(Value::Number(Num::int((t - s) as i128)))
            }
            "ADDDAYS" | "EDATE" | "EOMONTH" => {
                let d = as_date(&self.eval(&a[0], fr)?, &a[0])?;
                let n = whole(&as_num(&self.eval(&a[1], fr)?, &a[1])?, &a[1], "the count")?;
                if f == "ADDDAYS" {
                    let out = d + n;
                    let (y, _, _) = civil_from_days(out);
                    if !(1..=9999).contains(&y) {
                        return Err(ev(e, "the date is out of range"));
                    }
                    return Ok(Value::Date(out));
                }
                let (y, m, day) = civil_from_days(d);
                let total = y * 12 + (m - 1) + n;
                let (ny, nm) = (total.div_euclid(12), total.rem_euclid(12) + 1);
                if !(1..=9999).contains(&ny) {
                    return Err(ev(e, "the date is out of range"));
                }
                let last = days_in_month(ny, nm);
                let nd = if f == "EOMONTH" { last } else { day.min(last) };
                Ok(Value::Date(make_date(ny, nm, nd)?))
            }
            "POSITION" => match &fr.item {
                Some((_, i)) => Ok(Value::Number(Num::int(*i as i128 + 1))),
                None => Err(ev(e, "POSITION() only works for collection items")),
            },
            other => Err(ev(e, format!("unknown function \"{other}\""))),
        }
        .and_then(|v| {
            if let Value::List(l) = &v {
                self.check_len(l.len(), e)?;
            }
            Ok(v)
        })
    }

    fn node(&mut self, node: &NodeRef) -> Result<Option<Json>, EngineError> {
        let def = match node {
            NodeRef::Value(n) => &self.m.values[n],
            NodeRef::Item(c, n) => &self.m.item_values[c][n],
        };
        let element = match node {
            NodeRef::Value(n) => n.clone(),
            NodeRef::Item(c, n) => format!("{c}.{n}"),
        };
        let eval_one = |run: &mut Run<'m>, fr: &Frame| -> Result<(Value, Option<String>), EngineError> {
            for (xi, ex) in def.exceptions.iter().enumerate() {
                if as_bool(&run.eval(&ex.when, fr)?, &ex.when)? {
                    return Ok((run.eval(&ex.then, fr)?, Some(ex.label.clone().unwrap_or_else(|| format!("exception {}", xi + 1)))));
                }
            }
            Ok((run.eval(&def.formula, fr)?, None))
        };
        match node {
            NodeRef::Value(n) => {
                let (v, applied) = eval_one(self, &Frame::top()).map_err(|x| x.in_element(&element))?;
                let tr = self.opts.trace.then(|| {
                    let mut t = json!({ "element": n, "value": encode(&v) });
                    if let Some(a) = applied {
                        t["exception"] = json!(a);
                    }
                    t
                });
                self.values.insert(n.clone(), v);
                Ok(tr)
            }
            NodeRef::Item(c, n) => {
                let count = self.items.get(c).map_or(0, Vec::len);
                let cname: Rc<str> = Rc::from(c.as_str());
                let mut traced = Vec::new();
                for i in 0..count {
                    let fr = Frame { locals: Vec::new(), item: Some((cname.clone(), i)) };
                    let (v, applied) = eval_one(self, &fr).map_err(|x| x.in_element(&element).at_item(i))?;
                    if self.opts.trace {
                        let mut t = json!({ "value": encode(&v) });
                        if let Some(a) = applied {
                            t["exception"] = json!(a);
                        }
                        traced.push(t);
                    }
                    let items = self.items.get_mut(c).expect("collection exists");
                    Rc::make_mut(&mut items[i]).insert(n.clone(), v);
                }
                Ok(self.opts.trace.then(|| json!({ "element": n, "collection": c, "items": traced })))
            }
        }
    }
}

/// Evaluate a compiled model on JSON input.
pub fn evaluate(m: &Model, input: &Json, opts: &Options) -> Result<Outcome, EngineError> {
    let Json::Object(given) = input else { return Err(EngineError::input("the input must be an object of named inputs")) };
    if let Some(extra) = given.keys().find(|k| !m.inputs.contains_key(*k)) {
        return Err(EngineError::input(format!("unknown input \"{extra}\"")));
    }
    let mut inputs = BTreeMap::new();
    for (name, ty) in &m.inputs {
        inputs.insert(name.clone(), decode(given.get(name).unwrap_or(&Json::Null), ty, name)?);
    }
    let mut items = HashMap::new();
    // Every list a value or a check runs over: a check may run over a list no value uses.
    let collections: std::collections::BTreeSet<&String> = m.item_values.keys().chain(m.checks.iter().filter_map(|c| c.collection.as_ref())).collect();
    for c in collections {
        let list: Vec<Item> = match inputs.get(c) {
            Some(Value::List(l)) => l
                .iter()
                .map(|v| match v {
                    Value::Record(r) => Ok(r.clone()),
                    _ => Err(EngineError::input(format!("{c}: every item must be a record"))),
                })
                .collect::<Result<_, _>>()?,
            _ => Vec::new(),
        };
        items.insert(c.clone(), list);
    }
    let mut run = Run { m, opts, inputs, values: HashMap::new(), items, params: HashMap::new(), steps: 0 };
    let mut trace = Vec::new();
    let mut failed_checks = Vec::new();
    for node in &m.order {
        if let Some(t) = run.node(node)? {
            trace.push(t);
        }
    }
    for check in &m.checks {
        let fail = |i: Option<usize>| {
            let msg = check.message.clone().unwrap_or_else(|| format!("check \"{}\" did not hold", check.name));
            let mut er = EngineError::check(msg).in_element(&check.name);
            if let Some(i) = i {
                er = er.at_item(i);
            }
            er
        };
        match &check.collection {
            None => {
                if !as_bool(&run.eval(&check.formula, &Frame::top()).map_err(|x| x.in_element(&check.name))?, &check.formula)? {
                    if !opts.all_checks {
                        return Err(fail(None));
                    }
                    failed_checks.push(fail(None));
                }
            }
            Some(c) => {
                let count = run.items.get(c).map_or(0, Vec::len);
                let cname: Rc<str> = Rc::from(c.as_str());
                for i in 0..count {
                    let fr = Frame { locals: Vec::new(), item: Some((cname.clone(), i)) };
                    if !as_bool(&run.eval(&check.formula, &fr).map_err(|x| x.in_element(&check.name).at_item(i))?, &check.formula)? {
                        if !opts.all_checks {
                            return Err(fail(Some(i)));
                        }
                        failed_checks.push(fail(Some(i)));
                    }
                }
            }
        }
    }
    let mut outputs = serde_json::Map::new();
    for name in &m.outputs {
        let v = if let Some(v) = run.values.get(name) {
            v.clone()
        } else if m.item_values.contains_key(name) {
            run.collection_list(name)
        } else {
            run.inputs.get(name).cloned().unwrap_or(Value::Null)
        };
        outputs.insert(name.clone(), encode(&v));
    }
    Ok(Outcome { outputs, trace, steps: run.steps, failed_checks })
}
