//! Generic, parameterized building blocks. Every rate, band, cap, order and rounding rule arrives
//! as input data chosen by rules; nothing here knows about a country, industry or product.

use serde::{Deserialize, Serialize};

use crate::num::{add, mul, parse_int, BP_SCALE};
use crate::rounding::Rounding;
use crate::KernelError;

fn opt_int(field: &str, v: &Option<String>) -> Result<Option<i128>, KernelError> {
    v.as_ref().map(|s| parse_int(field, s)).transpose()
}

// ---------------------------------------------------------------- progressive bands

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Band {
    /// Upper bound of the band (inclusive) in minor units; omitted for the open top band.
    #[serde(default)]
    pub up_to: Option<String>,
    pub rate_bp: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProgressiveBandsInput {
    pub amount: String,
    pub bands: Vec<Band>,
    #[serde(default)]
    pub rounding: Rounding,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BandResult {
    pub from: String,
    pub to: Option<String>,
    pub base: String,
    pub amount: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProgressiveBandsResult {
    pub total: String,
    pub bands: Vec<BandResult>,
}

/// Apply rates to successive slices of an amount. Each slice's result is rounded, and the total is
/// the sum of the rounded slices. Bands must be in ascending order of `upTo`.
pub fn progressive_bands(input: &ProgressiveBandsInput) -> Result<ProgressiveBandsResult, KernelError> {
    let amount = parse_int("amount", &input.amount)?;
    if input.bands.is_empty() {
        return Err(KernelError::invalid("bands: at least one band is required"));
    }
    let mut lower = 0i128;
    let mut total = 0i128;
    let mut out = Vec::new();
    for (i, band) in input.bands.iter().enumerate() {
        let upper = opt_int("upTo", &band.up_to)?;
        if let Some(u) = upper {
            if u <= lower && i > 0 {
                return Err(KernelError::invalid("bands must be in ascending order"));
            }
        } else if i + 1 != input.bands.len() {
            return Err(KernelError::invalid("only the last band may be open-ended"));
        }
        let top = upper.map_or(amount, |u| u.min(amount));
        if top > lower {
            let base = top - lower;
            let value = input.rounding.div(mul(base, i128::from(band.rate_bp))?, BP_SCALE)?;
            total = add(total, value)?;
            out.push(BandResult { from: lower.to_string(), to: upper.map(|u| u.to_string()), base: base.to_string(), amount: value.to_string() });
        }
        match upper {
            Some(u) if amount > u => lower = u,
            _ => break,
        }
    }
    Ok(ProgressiveBandsResult { total: total.to_string(), bands: out })
}

// ---------------------------------------------------------------- capped percentage

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CappedPercentageInput {
    pub amount: String,
    pub rate_bp: i64,
    /// The part of the amount below this floor is excluded from the base.
    #[serde(default)]
    pub base_floor: Option<String>,
    /// The part of the amount above this ceiling is excluded from the base.
    #[serde(default)]
    pub base_ceiling: Option<String>,
    /// Lower and upper limits on the result.
    #[serde(default)]
    pub minimum: Option<String>,
    #[serde(default)]
    pub maximum: Option<String>,
    #[serde(default)]
    pub rounding: Rounding,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CappedPercentageResult {
    pub base: String,
    pub amount: String,
}

/// rate x clamp(amount, floor, ceiling) - floor, then limited to [minimum, maximum].
pub fn capped_percentage(input: &CappedPercentageInput) -> Result<CappedPercentageResult, KernelError> {
    let amount = parse_int("amount", &input.amount)?;
    let floor = opt_int("baseFloor", &input.base_floor)?.unwrap_or(0);
    let ceiling = opt_int("baseCeiling", &input.base_ceiling)?;
    if let Some(c) = ceiling {
        if c < floor {
            return Err(KernelError::invalid("baseCeiling must not be below baseFloor"));
        }
    }
    let capped = ceiling.map_or(amount, |c| amount.min(c));
    let base = (capped - floor).max(0);
    let mut value = input.rounding.div(mul(base, i128::from(input.rate_bp))?, BP_SCALE)?;
    let min = opt_int("minimum", &input.minimum)?;
    let max = opt_int("maximum", &input.maximum)?;
    if let (Some(lo), Some(hi)) = (min, max) {
        if lo > hi {
            return Err(KernelError::invalid("minimum must not exceed maximum"));
        }
    }
    if let Some(lo) = min {
        value = value.max(lo);
    }
    if let Some(hi) = max {
        value = value.min(hi);
    }
    Ok(CappedPercentageResult { base: base.to_string(), amount: value.to_string() })
}

// ---------------------------------------------------------------- ordered adjustments

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum Adjustment {
    /// Change by a percentage of the running amount (negative = reduction).
    #[serde(rename = "percent", rename_all = "camelCase")]
    Percent { id: String, value_bp: i64 },
    /// Change by a fixed amount (negative = reduction).
    #[serde(rename = "fixed", rename_all = "camelCase")]
    Fixed { id: String, amount: String },
    /// Replace the running amount.
    #[serde(rename = "set", rename_all = "camelCase")]
    Set { id: String, amount: String },
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdjustmentsInput {
    pub base: String,
    pub adjustments: Vec<Adjustment>,
    #[serde(default)]
    pub rounding: Rounding,
    /// Stop the running amount at zero instead of going negative (default true).
    #[serde(default)]
    pub floor_at_zero: Option<bool>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AdjustmentStep {
    pub id: String,
    pub delta: String,
    pub after: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AdjustmentsResult {
    pub steps: Vec<AdjustmentStep>,
    pub result: String,
}

/// Apply adjustments in the order given, each on the running amount.
pub fn apply_adjustments(input: &AdjustmentsInput) -> Result<AdjustmentsResult, KernelError> {
    let mut running = parse_int("base", &input.base)?;
    let floor = input.floor_at_zero.unwrap_or(true);
    let mut steps = Vec::with_capacity(input.adjustments.len());
    for adj in &input.adjustments {
        let (id, next) = match adj {
            Adjustment::Percent { id, value_bp } => (id, add(running, input.rounding.div(mul(running, i128::from(*value_bp))?, BP_SCALE)?)?),
            Adjustment::Fixed { id, amount } => (id, add(running, parse_int("amount", amount)?)?),
            Adjustment::Set { id, amount } => (id, parse_int("amount", amount)?),
        };
        let next = if floor { next.max(0) } else { next };
        steps.push(AdjustmentStep { id: id.clone(), delta: (next - running).to_string(), after: next.to_string() });
        running = next;
    }
    Ok(AdjustmentsResult { steps, result: running.to_string() })
}

// ---------------------------------------------------------------- proration and periods

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProrateInput {
    pub amount: String,
    pub part: String,
    pub whole: String,
    #[serde(default)]
    pub rounding: Rounding,
}

/// amount x part / whole.
pub fn prorate(input: &ProrateInput) -> Result<serde_json::Value, KernelError> {
    let amount = parse_int("amount", &input.amount)?;
    let part = parse_int("part", &input.part)?;
    let whole = parse_int("whole", &input.whole)?;
    if whole <= 0 || part < 0 || part > whole {
        return Err(KernelError::invalid("prorate needs 0 <= part <= whole and whole > 0"));
    }
    Ok(serde_json::json!({ "amount": input.rounding.div(mul(amount, part)?, whole)?.to_string() }))
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PeriodInput {
    /// ISO dates (YYYY-MM-DD), both inclusive.
    pub from: String,
    pub to: String,
}

/// Days since 1970-01-01 for a proleptic Gregorian date (Hinnant's civil-days algorithm).
pub fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

fn parse_date(field: &str, s: &str) -> Result<i64, KernelError> {
    let parts: Vec<&str> = s.split('-').collect();
    let bad = || KernelError::invalid(&format!("{field}: expected YYYY-MM-DD, got {s:?}"));
    if parts.len() != 3 {
        return Err(bad());
    }
    let y: i64 = parts[0].parse().map_err(|_| bad())?;
    let m: i64 = parts[1].parse().map_err(|_| bad())?;
    let d: i64 = parts[2].parse().map_err(|_| bad())?;
    if !(1..=12).contains(&m) || d < 1 {
        return Err(bad());
    }
    let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
    let dim = [31, if leap { 29 } else { 28 }, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    if d > dim[(m - 1) as usize] {
        return Err(bad());
    }
    Ok(days_from_civil(y, m, d))
}

/// Inclusive number of days between two ISO dates.
pub fn period_days(input: &PeriodInput) -> Result<serde_json::Value, KernelError> {
    let from = parse_date("from", &input.from)?;
    let to = parse_date("to", &input.to)?;
    if to < from {
        return Err(KernelError::invalid("period end is before its start"));
    }
    Ok(serde_json::json!({ "days": to - from + 1 }))
}
