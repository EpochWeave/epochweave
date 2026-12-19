//! Price resolution: price lists with quantity breaks, customer-specific lists and validity dates.

use serde::{Deserialize, Serialize};

use crate::num::parse_int;
use crate::KernelError;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PriceEntry {
    pub price_list: String,
    pub item: String,
    /// Minimum quantity (thousandths) for this price to apply.
    #[serde(default)]
    pub min_quantity: Option<String>,
    pub unit_price: String,
    /// Inclusive validity window as ISO dates (YYYY-MM-DD); string comparison is exact for ISO dates.
    #[serde(default)]
    pub valid_from: Option<String>,
    #[serde(default)]
    pub valid_to: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PriceQuery {
    pub item: String,
    pub quantity: String,
    pub date: String,
    /// Price lists to try, most specific first (e.g. customer list, then "retail").
    pub price_lists: Vec<String>,
    pub entries: Vec<PriceEntry>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PriceResult {
    pub unit_price: String,
    pub price_list: String,
    pub min_quantity: String,
}

/// Resolve the unit price: the first price list (in the given order) that has a valid entry wins;
/// within it, the entry with the highest quantity break not above the requested quantity.
pub fn resolve_price(q: &PriceQuery) -> Result<PriceResult, KernelError> {
    let qty = parse_int("quantity", &q.quantity)?;
    for list in &q.price_lists {
        let mut best: Option<(i128, &PriceEntry)> = None;
        for e in q.entries.iter().filter(|e| &e.price_list == list && e.item == q.item) {
            if let Some(from) = &e.valid_from {
                if q.date.as_str() < from.as_str() {
                    continue;
                }
            }
            if let Some(to) = &e.valid_to {
                if q.date.as_str() > to.as_str() {
                    continue;
                }
            }
            let min = match &e.min_quantity {
                Some(m) => parse_int("minQuantity", m)?,
                None => 0,
            };
            if min > qty {
                continue;
            }
            if best.as_ref().is_none_or(|(b, _)| min > *b) {
                best = Some((min, e));
            }
        }
        if let Some((min, e)) = best {
            parse_int("unitPrice", &e.unit_price)?;
            return Ok(PriceResult { unit_price: e.unit_price.clone(), price_list: list.clone(), min_quantity: min.to_string() });
        }
    }
    Err(KernelError::not_found(&format!("no price for item {} on {}", q.item, q.date)))
}
