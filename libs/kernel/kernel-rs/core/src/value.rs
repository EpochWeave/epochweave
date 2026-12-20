//! Values and types of the formula language, dates, and the JSON encoding used at the boundary.
//!
//! JSON encoding (both directions):
//! - number: a string ("12.5", "-3", "1/3"); whole JSON integers are accepted on input. JSON
//!   floats are refused, so a binary float can never enter a calculation.
//! - money: {"amount": <number>, "currency": "USD"}
//! - date: "YYYY-MM-DD"; bool: true/false; text: a string; list: an array; record: an object.
//! - null: an empty value, allowed for any type.

use std::collections::BTreeMap;
use std::fmt;
use std::rc::Rc;

use serde_json::{Map, Value as Json};

use crate::error::EngineError;
use crate::number::Num;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Type {
    Number,
    Money,
    Bool,
    Text,
    Date,
    /// The type of the literal NULL; fits any type.
    Null,
    /// Unknown element type (an empty list literal, ERROR()); fits any type.
    Any,
    List(Box<Type>),
    Record(BTreeMap<String, Type>),
    /// One item of a model collection: input fields plus the collection's computed values.
    Item(String),
}

impl Type {
    /// Parse a declared type: "number" | "money" | "bool" | "text" | "date" | {"list": T} | {"record": {..}}.
    pub fn from_spec(spec: &Json, path: &str) -> Result<Type, EngineError> {
        match spec {
            Json::String(s) => match s.as_str() {
                "number" => Ok(Type::Number),
                "money" => Ok(Type::Money),
                "bool" => Ok(Type::Bool),
                "text" => Ok(Type::Text),
                "date" => Ok(Type::Date),
                other => Err(EngineError::model(format!("{path}: unknown type \"{other}\"; use number, money, bool, text, date, {{\"list\": ...}} or {{\"record\": {{...}}}}"))),
            },
            Json::Object(o) if o.len() == 1 && o.contains_key("list") => Ok(Type::List(Box::new(Type::from_spec(&o["list"], &format!("{path}[]"))?))),
            Json::Object(o) if o.len() == 1 && o.contains_key("record") => {
                let Json::Object(fields) = &o["record"] else {
                    return Err(EngineError::model(format!("{path}: \"record\" must map field names to types")));
                };
                let mut out = BTreeMap::new();
                for (k, v) in fields {
                    check_name(k, path)?;
                    out.insert(k.clone(), Type::from_spec(v, &format!("{path}.{k}"))?);
                }
                Ok(Type::Record(out))
            }
            _ => Err(EngineError::model(format!("{path}: a type must be a name or {{\"list\": T}} or {{\"record\": {{...}}}}"))),
        }
    }

    pub fn to_spec(&self) -> Json {
        match self {
            Type::Number => "number".into(),
            Type::Money => "money".into(),
            Type::Bool => "bool".into(),
            Type::Text => "text".into(),
            Type::Date => "date".into(),
            Type::Null | Type::Any => "any".into(),
            Type::List(t) => serde_json::json!({ "list": t.to_spec() }),
            Type::Record(f) => serde_json::json!({ "record": f.iter().map(|(k, v)| (k.clone(), v.to_spec())).collect::<Map<_, _>>() }),
            Type::Item(c) => serde_json::json!({ "item": c }),
        }
    }

    pub fn is_open(&self) -> bool {
        matches!(self, Type::Null | Type::Any)
    }
}

impl fmt::Display for Type {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Type::Number => write!(f, "number"),
            Type::Money => write!(f, "money"),
            Type::Bool => write!(f, "yes/no"),
            Type::Text => write!(f, "text"),
            Type::Date => write!(f, "date"),
            Type::Null => write!(f, "empty"),
            Type::Any => write!(f, "any value"),
            Type::List(t) => write!(f, "list of {t}"),
            Type::Record(fields) => write!(f, "record {{{}}}", fields.keys().cloned().collect::<Vec<_>>().join(", ")),
            Type::Item(c) => write!(f, "item of {c}"),
        }
    }
}

/// Names of inputs, values, fields and functions: a letter, then letters, digits or underscores.
pub fn check_name(name: &str, path: &str) -> Result<(), EngineError> {
    let mut chars = name.chars();
    let ok = matches!(chars.next(), Some(c) if c.is_ascii_alphabetic()) && chars.all(|c| c.is_ascii_alphanumeric() || c == '_') && name.len() <= 64;
    if ok {
        Ok(())
    } else {
        Err(EngineError::model(format!("{path}: \"{name}\" is not a valid name (start with a letter; letters, digits and _ only; at most 64 characters)")))
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum Value {
    Null,
    Number(Num),
    /// Amount and currency. A zero with no currency (the sum of an empty list) adopts the currency
    /// of whatever it is combined with.
    Money(Num, Option<Rc<str>>),
    Bool(bool),
    Text(Rc<str>),
    /// Days since 1970-01-01.
    Date(i64),
    List(Rc<Vec<Value>>),
    Record(Rc<BTreeMap<String, Value>>),
}

impl Value {
    pub fn kind(&self) -> &'static str {
        match self {
            Value::Null => "empty",
            Value::Number(_) => "number",
            Value::Money(..) => "money",
            Value::Bool(_) => "yes/no",
            Value::Text(_) => "text",
            Value::Date(_) => "date",
            Value::List(_) => "list",
            Value::Record(_) => "record",
        }
    }

    pub fn list(items: Vec<Value>) -> Value {
        Value::List(Rc::new(items))
    }

    pub fn text(s: impl AsRef<str>) -> Value {
        Value::Text(Rc::from(s.as_ref()))
    }
}

pub fn check_currency(c: &str) -> Result<(), EngineError> {
    if (2..=10).contains(&c.len()) && c.bytes().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit()) {
        Ok(())
    } else {
        Err(EngineError::input(format!("\"{c}\" is not a currency code (2 to 10 capital letters or digits, e.g. USD)")))
    }
}

// ---------- dates ----------

pub fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

pub fn civil_from_days(z: i64) -> (i64, i64, i64) {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m, d)
}

pub fn days_in_month(y: i64, m: i64) -> i64 {
    match m {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        _ => {
            if (y % 4 == 0 && y % 100 != 0) || y % 400 == 0 {
                29
            } else {
                28
            }
        }
    }
}

pub fn make_date(y: i64, m: i64, d: i64) -> Result<i64, EngineError> {
    if !(1..=9999).contains(&y) || !(1..=12).contains(&m) || d < 1 || d > days_in_month(y, m) {
        return Err(EngineError::eval(format!("{y:04}-{m:02}-{d:02} is not a valid date")));
    }
    Ok(days_from_civil(y, m, d))
}

pub fn parse_date(s: &str) -> Result<i64, EngineError> {
    let b = s.as_bytes();
    let ok = b.len() == 10 && b[4] == b'-' && b[7] == b'-' && s.bytes().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit());
    if !ok {
        return Err(EngineError::input(format!("\"{s}\" is not a date; use YYYY-MM-DD")));
    }
    let y = s[0..4].parse().unwrap_or(0);
    let m = s[5..7].parse().unwrap_or(0);
    let d = s[8..10].parse().unwrap_or(0);
    make_date(y, m, d).map_err(|_| EngineError::input(format!("\"{s}\" is not a valid date")))
}

pub fn format_date(days: i64) -> String {
    let (y, m, d) = civil_from_days(days);
    format!("{y:04}-{m:02}-{d:02}")
}

// ---------- JSON boundary ----------

pub fn decode_number(j: &Json, path: &str) -> Result<Num, EngineError> {
    match j {
        Json::String(s) => Num::parse(s).map_err(|e| EngineError::input(format!("{path}: {}", e.message))),
        Json::Number(n) => {
            if let Some(i) = n.as_i64() {
                Ok(Num::int(i as i128))
            } else if let Some(u) = n.as_u64() {
                Ok(Num::int(u as i128))
            } else {
                Err(EngineError::input(format!("{path}: decimal numbers must be sent as strings (\"12.50\"), never as JSON floats")))
            }
        }
        _ => Err(EngineError::input(format!("{path}: expected a number"))),
    }
}

/// Decode input JSON as the declared type.
pub fn decode(j: &Json, ty: &Type, path: &str) -> Result<Value, EngineError> {
    if j.is_null() {
        return Ok(Value::Null);
    }
    let wrong = |what: &str| EngineError::input(format!("{path}: expected {what}"));
    Ok(match ty {
        Type::Number => Value::Number(decode_number(j, path)?),
        Type::Money => {
            let Json::Object(o) = j else { return Err(wrong("money as {\"amount\": \"12.50\", \"currency\": \"USD\"}")) };
            if o.keys().any(|k| k != "amount" && k != "currency") {
                return Err(wrong("money with only \"amount\" and \"currency\""));
            }
            let amount = decode_number(o.get("amount").unwrap_or(&Json::Null), &format!("{path}.amount"))?;
            let currency = match o.get("currency") {
                Some(Json::String(c)) => {
                    check_currency(c).map_err(|e| EngineError::input(format!("{path}.currency: {}", e.message)))?;
                    Some(Rc::from(c.as_str()))
                }
                Some(Json::Null) | None if amount.is_zero() => None,
                _ => return Err(wrong("a currency code in money")),
            };
            Value::Money(amount, currency)
        }
        Type::Bool => Value::Bool(j.as_bool().ok_or_else(|| wrong("true or false"))?),
        Type::Text => Value::text(j.as_str().ok_or_else(|| wrong("text"))?),
        Type::Date => Value::Date(parse_date(j.as_str().ok_or_else(|| wrong("a date \"YYYY-MM-DD\""))?).map_err(|e| EngineError::input(format!("{path}: {}", e.message)))?),
        Type::List(t) => {
            let Json::Array(a) = j else { return Err(wrong("a list")) };
            if a.len() > crate::eval::MAX_LIST {
                return Err(EngineError::limit(format!("{path}: lists are limited to {} items", crate::eval::MAX_LIST)));
            }
            Value::list(a.iter().enumerate().map(|(i, x)| decode(x, t, &format!("{path}[{i}]"))).collect::<Result<_, _>>()?)
        }
        Type::Record(fields) => {
            let Json::Object(o) = j else { return Err(wrong("a record")) };
            if let Some(extra) = o.keys().find(|k| !fields.contains_key(*k)) {
                return Err(EngineError::input(format!("{path}: unknown field \"{extra}\"")));
            }
            let mut out = BTreeMap::new();
            for (k, t) in fields {
                out.insert(k.clone(), decode(o.get(k).unwrap_or(&Json::Null), t, &format!("{path}.{k}"))?);
            }
            Value::Record(Rc::new(out))
        }
        Type::Null | Type::Any | Type::Item(_) => return Err(EngineError::model(format!("{path}: values of this type cannot be supplied as input"))),
    })
}

/// Decode an expected value from an example: like `decode`, but records keep only the fields given,
/// so an example can check a few fields of a large record.
pub fn decode_expected(j: &Json, ty: &Type, path: &str) -> Result<Value, EngineError> {
    match (ty, j) {
        (Type::Record(fields), Json::Object(o)) => {
            let mut out = BTreeMap::new();
            for (k, v) in o {
                let t = fields.get(k).ok_or_else(|| EngineError::input(format!("{path}: unknown field \"{k}\"")))?;
                out.insert(k.clone(), decode_expected(v, t, &format!("{path}.{k}"))?);
            }
            Ok(Value::Record(Rc::new(out)))
        }
        (Type::List(t), Json::Array(a)) => Ok(Value::list(a.iter().enumerate().map(|(i, x)| decode_expected(x, t, &format!("{path}[{i}]"))).collect::<Result<_, _>>()?)),
        _ => decode(j, ty, path),
    }
}

pub fn encode(v: &Value) -> Json {
    match v {
        Value::Null => Json::Null,
        Value::Number(n) => Json::String(n.to_string()),
        Value::Money(n, c) => serde_json::json!({ "amount": n.to_string(), "currency": c.as_deref() }),
        Value::Bool(b) => Json::Bool(*b),
        Value::Text(s) => Json::String(s.to_string()),
        Value::Date(d) => Json::String(format_date(*d)),
        Value::List(items) => Json::Array(items.iter().map(encode).collect()),
        Value::Record(f) => Json::Object(f.iter().map(|(k, v)| (k.clone(), encode(v))).collect()),
    }
}

/// Exact equality used by tests and examples: numbers by value, money by amount and currency
/// (a currency-less zero equals any zero), records by the fields both sides have when `partial`.
pub fn same(actual: &Value, expected: &Value, partial: bool) -> bool {
    match (actual, expected) {
        (Value::Number(a), Value::Number(b)) => a == b,
        (Value::Money(a, ca), Value::Money(b, cb)) => a == b && (ca == cb || (a.is_zero() && (ca.is_none() || cb.is_none()))),
        (Value::List(a), Value::List(b)) => a.len() == b.len() && a.iter().zip(b.iter()).all(|(x, y)| same(x, y, partial)),
        (Value::Record(a), Value::Record(b)) => {
            if !partial && a.len() != b.len() {
                return false;
            }
            b.iter().all(|(k, ev)| match a.get(k) {
                Some(av) => same(av, ev, partial),
                None => matches!(ev, Value::Null),
            })
        }
        (a, b) => a == b,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates_round_trip() {
        for s in ["1970-01-01", "2024-02-29", "2026-12-31", "0001-01-01", "9999-12-31"] {
            assert_eq!(format_date(parse_date(s).unwrap()), s);
        }
        assert!(parse_date("2025-02-29").is_err());
        assert!(parse_date("2025-2-01").is_err());
    }

    #[test]
    fn floats_are_refused() {
        let j: Json = serde_json::from_str("12.5").unwrap();
        assert!(decode(&j, &Type::Number, "x").is_err());
        let j: Json = serde_json::from_str("\"12.5\"").unwrap();
        assert_eq!(decode(&j, &Type::Number, "x").unwrap(), Value::Number(Num::parse("12.5").unwrap()));
    }
}
