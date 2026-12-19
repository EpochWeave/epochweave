//! Tax on lines and documents. Categories, rates and rounding come from the caller (rules own the
//! tables; the kernel owns the arithmetic).

use serde::{Deserialize, Serialize};

use crate::num::{add, allocate, mul, parse_int, BP_SCALE, QTY_SCALE};
use crate::rounding::Rounding;
use crate::KernelError;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaxCategory {
    /// Category code chosen by the caller.
    pub code: String,
    /// Rate in basis points (100 = 1%).
    pub rate_bp: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentLineInput {
    pub id: String,
    /// Quantity in thousandths, as an integer string ("1500" = 1.5).
    pub quantity: String,
    /// Unit price in minor units, as an integer string.
    pub unit_price: String,
    pub tax_code: String,
    /// Line discount in basis points of the line amount.
    #[serde(default)]
    pub discount_bp: Option<i64>,
    /// Fixed line discount in minor units.
    #[serde(default)]
    pub discount_amount: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentInput {
    pub currency: String,
    /// true when unit prices already include tax.
    pub prices_include_tax: bool,
    pub lines: Vec<DocumentLineInput>,
    pub tax_categories: Vec<TaxCategory>,
    /// Document-level discount in minor units, spread over lines in proportion to their amounts.
    #[serde(default)]
    pub document_discount: Option<String>,
    /// Rounding for line amounts, discounts and tax (default: half up to the minor unit).
    #[serde(default)]
    pub rounding: Rounding,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LineResult {
    pub id: String,
    pub gross_before_discount: String,
    pub discount: String,
    pub net: String,
    pub tax: String,
    pub total: String,
    pub tax_code: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TaxSummary {
    pub code: String,
    pub rate_bp: i64,
    pub taxable: String,
    pub tax: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DocumentResult {
    pub currency: String,
    pub lines: Vec<LineResult>,
    pub taxes: Vec<TaxSummary>,
    pub subtotal: String,
    pub discount_total: String,
    pub tax_total: String,
    pub total: String,
}

/// Split a tax-inclusive amount into (net, tax). Tax is rounded; net is the exact remainder.
pub fn split_inclusive(gross: i128, rate_bp: i128, rounding: &Rounding) -> Result<(i128, i128), KernelError> {
    let tax = rounding.div(mul(gross, rate_bp)?, BP_SCALE + rate_bp)?;
    Ok((gross - tax, tax))
}

/// Tax on a tax-exclusive amount.
pub fn tax_exclusive(net: i128, rate_bp: i128, rounding: &Rounding) -> Result<i128, KernelError> {
    rounding.div(mul(net, rate_bp)?, BP_SCALE)
}

/// Compute a sales or purchase document: line amounts, discounts, tax per category and totals.
/// Totals always equal the sum of the lines (no independent rounding at document level).
pub fn compute_document(input: &DocumentInput) -> Result<DocumentResult, KernelError> {
    if input.lines.is_empty() {
        return Err(KernelError::invalid("document has no lines"));
    }
    let rate_of = |code: &str| -> Result<i128, KernelError> {
        input
            .tax_categories
            .iter()
            .find(|c| c.code == code)
            .map(|c| i128::from(c.rate_bp))
            .ok_or_else(|| KernelError::invalid(&format!("unknown tax code {code}")))
    };

    // 1. Line amounts after line discounts (in the same tax basis as the prices).
    let mut amounts = Vec::with_capacity(input.lines.len());
    let mut befores = Vec::with_capacity(input.lines.len());
    let mut line_discounts = Vec::with_capacity(input.lines.len());
    for line in &input.lines {
        let qty = parse_int("quantity", &line.quantity)?;
        let price = parse_int("unitPrice", &line.unit_price)?;
        if qty <= 0 {
            return Err(KernelError::invalid(&format!("line {}: quantity must be positive", line.id)));
        }
        if price < 0 {
            return Err(KernelError::invalid(&format!("line {}: price must not be negative", line.id)));
        }
        let before = Rounding::default().div(mul(qty, price)?, QTY_SCALE)?;
        let mut discount = 0i128;
        if let Some(bp) = line.discount_bp {
            if !(0..=10_000).contains(&bp) {
                return Err(KernelError::invalid(&format!("line {}: discount must be 0..100%", line.id)));
            }
            discount = add(discount, Rounding::default().div(mul(before, i128::from(bp))?, BP_SCALE)?)?;
        }
        if let Some(fixed) = &line.discount_amount {
            discount = add(discount, parse_int("discountAmount", fixed)?)?;
        }
        if discount > before {
            return Err(KernelError::invalid(&format!("line {}: discount exceeds line amount", line.id)));
        }
        befores.push(before);
        line_discounts.push(discount);
        amounts.push(before - discount);
    }

    // 2. Document discount spread exactly over lines by amount.
    if let Some(doc_discount) = &input.document_discount {
        let d = parse_int("documentDiscount", doc_discount)?;
        let total: i128 = amounts.iter().sum();
        if d < 0 || d > total {
            return Err(KernelError::invalid("document discount must be between 0 and the document amount"));
        }
        let shares = allocate(d, &amounts)?;
        for (i, share) in shares.iter().enumerate() {
            amounts[i] -= share;
            line_discounts[i] += share;
        }
    }

    // 3. Tax per line, then summaries.
    let mut lines = Vec::with_capacity(input.lines.len());
    let mut summaries: Vec<TaxSummary> = Vec::new();
    let (mut subtotal, mut tax_total, mut discount_total) = (0i128, 0i128, 0i128);
    for (i, line) in input.lines.iter().enumerate() {
        let rate = rate_of(&line.tax_code)?;
        let (net, tax) = if input.prices_include_tax {
            split_inclusive(amounts[i], rate, &input.rounding)?
        } else {
            (amounts[i], tax_exclusive(amounts[i], rate, &input.rounding)?)
        };
        subtotal = add(subtotal, net)?;
        tax_total = add(tax_total, tax)?;
        discount_total = add(discount_total, line_discounts[i])?;
        match summaries.iter_mut().find(|s| s.code == line.tax_code) {
            Some(s) => {
                s.taxable = (parse_int("taxable", &s.taxable)? + net).to_string();
                s.tax = (parse_int("tax", &s.tax)? + tax).to_string();
            }
            None => summaries.push(TaxSummary {
                code: line.tax_code.clone(),
                rate_bp: i64::try_from(rate).map_err(|_| KernelError::invalid("rate overflow"))?,
                taxable: net.to_string(),
                tax: tax.to_string(),
            }),
        }
        lines.push(LineResult {
            id: line.id.clone(),
            gross_before_discount: befores[i].to_string(),
            discount: line_discounts[i].to_string(),
            net: net.to_string(),
            tax: tax.to_string(),
            total: (net + tax).to_string(),
            tax_code: line.tax_code.clone(),
        });
    }
    summaries.sort_by(|a, b| a.code.cmp(&b.code));
    Ok(DocumentResult {
        currency: input.currency.clone(),
        lines,
        taxes: summaries,
        subtotal: subtotal.to_string(),
        discount_total: discount_total.to_string(),
        tax_total: tax_total.to_string(),
        total: (subtotal + tax_total).to_string(),
    })
}
