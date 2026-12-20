//! Tax on lines and documents. Categories, rates, stacking order and rounding all come from the
//! caller (rules own the tables; the kernel owns the arithmetic). Nothing here names a country, a
//! tax or a rate.
//!
//! Document calculation, in order:
//! 1. Line amount = quantity x unit price, rounded with `amountRounding`.
//! 2. Line discounts (percentage, then fixed), percentage rounded with `amountRounding`.
//! 3. Document discount spread exactly over lines in proportion to their amounts.
//! 4. Tax components per line, in the order given. A `compound` component is charged on the line
//!    net plus the components before it; any other component on the line net alone.
//! 5. Tax rounded with `rounding`, per line and component (`taxRoundingLevel: "line"`, default) or
//!    once per tax code for the whole document and apportioned back to lines exactly
//!    (`taxRoundingLevel: "document"`).
//!
//! Totals always equal the sum of the lines; inclusive prices always reconstruct exactly
//! (net + tax = amount).

use serde::{Deserialize, Serialize};

use crate::num::{add, allocate, mul, parse_int, BP_SCALE, QTY_SCALE};
use crate::rational::{apportion, Rational};
use crate::rounding::Rounding;
use crate::KernelError;

/// Most tax components a single line may carry.
pub const MAX_COMPONENTS: usize = 8;
/// Highest accepted rate: 1,000,000 bp = 10,000%.
pub const MAX_RATE_BP: i64 = 1_000_000;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaxCategory {
    /// Category code chosen by the caller.
    pub code: String,
    /// Rate in basis points (100 = 1%). Never negative.
    pub rate_bp: i64,
    /// Charged on the net plus the components listed before it on the same line.
    #[serde(default)]
    pub compound: bool,
}

#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum TaxRoundingLevel {
    /// Round each tax component on each line.
    #[default]
    Line,
    /// Round each tax code's total once for the whole document, then apportion it to lines.
    Document,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentLineInput {
    pub id: String,
    /// Quantity in thousandths, as an integer string ("1500" = 1.5).
    pub quantity: String,
    /// Unit price in minor units, as an integer string.
    pub unit_price: String,
    /// One tax code. Use `taxCodes` instead for several components.
    #[serde(default)]
    pub tax_code: Option<String>,
    /// Tax codes applied to this line, in order.
    #[serde(default)]
    pub tax_codes: Option<Vec<String>>,
    /// Line discount in basis points of the line amount (0..=10000).
    #[serde(default)]
    pub discount_bp: Option<i64>,
    /// Fixed line discount in minor units. Never negative.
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
    /// Rounding for tax (default: half up to the minor unit).
    #[serde(default)]
    pub rounding: Rounding,
    /// Rounding for line amounts and percentage discounts. Defaults to `rounding`.
    #[serde(default)]
    pub amount_rounding: Option<Rounding>,
    #[serde(default)]
    pub tax_rounding_level: TaxRoundingLevel,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LineTax {
    pub code: String,
    pub rate_bp: i64,
    /// Amount this component was charged on.
    pub base: String,
    pub tax: String,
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
    pub taxes: Vec<LineTax>,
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
    if rate_bp < 0 {
        return Err(KernelError::invalid("rate must not be negative"));
    }
    let tax = rounding.div(mul(gross, rate_bp)?, BP_SCALE + rate_bp)?;
    Ok((gross - tax, tax))
}

/// Tax on a tax-exclusive amount.
pub fn tax_exclusive(net: i128, rate_bp: i128, rounding: &Rounding) -> Result<i128, KernelError> {
    if rate_bp < 0 {
        return Err(KernelError::invalid("rate must not be negative"));
    }
    rounding.div(mul(net, rate_bp)?, BP_SCALE)
}

struct Component<'a> {
    category: &'a TaxCategory,
    rate: Rational,
}

/// Exact taxes for one line's components. `amount` is the line amount after discounts, in the
/// same basis as the prices (inclusive or exclusive).
fn exact_line_taxes(amount: i128, components: &[Component<'_>], inclusive: bool) -> Result<Vec<Rational>, KernelError> {
    // f[i] = component i's base as a multiple of the net: 1, or 1 + taxes before it (compound).
    let mut factors: Vec<Rational> = Vec::with_capacity(components.len());
    let mut tax_so_far = Rational::ZERO; // sum of r_j * f_j, as a multiple of the net
    for c in components {
        let f = if c.category.compound { Rational::from_int(1).add(&tax_so_far)? } else { Rational::from_int(1) };
        tax_so_far = tax_so_far.add(&c.rate.mul(&f)?)?;
        factors.push(f);
    }
    let net = if inclusive {
        // amount = net * (1 + sum r_j f_j)
        Rational::from_int(amount).div(&Rational::from_int(1).add(&tax_so_far)?)?
    } else {
        Rational::from_int(amount)
    };
    components.iter().zip(&factors).map(|(c, f)| net.mul(f)?.mul(&c.rate)).collect()
}

/// Compute a sales or purchase document: line amounts, discounts, tax per component and code, and
/// totals. See the module docs for the order of operations.
pub fn compute_document(input: &DocumentInput) -> Result<DocumentResult, KernelError> {
    if input.lines.is_empty() {
        return Err(KernelError::invalid("document has no lines"));
    }
    let tax_rounding = &input.rounding;
    let amount_rounding = input.amount_rounding.as_ref().unwrap_or(tax_rounding);

    for c in &input.tax_categories {
        if !(0..=MAX_RATE_BP).contains(&c.rate_bp) {
            return Err(KernelError::invalid(&format!("tax code {}: rate must be between 0 and {MAX_RATE_BP} bp", c.code)));
        }
    }
    let category = |code: &str| -> Result<&TaxCategory, KernelError> {
        input.tax_categories.iter().find(|c| c.code == code).ok_or_else(|| KernelError::invalid(&format!("unknown tax code {code}")))
    };

    // 1-2. Line amounts after line discounts (in the same tax basis as the prices).
    let mut amounts = Vec::with_capacity(input.lines.len());
    let mut befores = Vec::with_capacity(input.lines.len());
    let mut line_discounts = Vec::with_capacity(input.lines.len());
    let mut line_components: Vec<Vec<Component<'_>>> = Vec::with_capacity(input.lines.len());
    for line in &input.lines {
        let qty = parse_int("quantity", &line.quantity)?;
        let price = parse_int("unitPrice", &line.unit_price)?;
        if qty <= 0 {
            return Err(KernelError::invalid(&format!("line {}: quantity must be positive", line.id)));
        }
        if price < 0 {
            return Err(KernelError::invalid(&format!("line {}: price must not be negative", line.id)));
        }
        let before = amount_rounding.div(mul(qty, price)?, QTY_SCALE)?;
        let mut discount = 0i128;
        if let Some(bp) = line.discount_bp {
            if !(0..=10_000).contains(&bp) {
                return Err(KernelError::invalid(&format!("line {}: discount must be 0..100%", line.id)));
            }
            discount = add(discount, amount_rounding.div(mul(before, i128::from(bp))?, BP_SCALE)?)?;
        }
        if let Some(fixed) = &line.discount_amount {
            let fixed = parse_int("discountAmount", fixed)?;
            if fixed < 0 {
                return Err(KernelError::invalid(&format!("line {}: discount amount must not be negative", line.id)));
            }
            discount = add(discount, fixed)?;
        }
        if discount > before {
            return Err(KernelError::invalid(&format!("line {}: discount exceeds line amount", line.id)));
        }

        let codes: Vec<&str> = match (&line.tax_code, &line.tax_codes) {
            (Some(_), Some(_)) => {
                return Err(KernelError::invalid(&format!("line {}: give taxCode or taxCodes, not both", line.id)));
            }
            (Some(code), None) => vec![code.as_str()],
            (None, Some(codes)) => codes.iter().map(String::as_str).collect(),
            (None, None) => return Err(KernelError::invalid(&format!("line {}: taxCode or taxCodes is required", line.id))),
        };
        if codes.is_empty() || codes.len() > MAX_COMPONENTS {
            return Err(KernelError::invalid(&format!("line {}: between 1 and {MAX_COMPONENTS} tax codes", line.id)));
        }
        for (i, code) in codes.iter().enumerate() {
            if codes[..i].contains(code) {
                return Err(KernelError::invalid(&format!("line {}: tax code {code} listed twice", line.id)));
            }
        }
        let components = codes
            .iter()
            .map(|code| {
                let c = category(code)?;
                Ok(Component { category: c, rate: Rational::new(i128::from(c.rate_bp), BP_SCALE)? })
            })
            .collect::<Result<Vec<_>, KernelError>>()?;

        befores.push(before);
        line_discounts.push(discount);
        amounts.push(before - discount);
        line_components.push(components);
    }

    // 3. Document discount spread exactly over lines by amount.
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

    // 4. Exact taxes per line and component.
    let inclusive = input.prices_include_tax;
    let exact: Vec<Vec<Rational>> = amounts
        .iter()
        .zip(&line_components)
        .map(|(amount, comps)| exact_line_taxes(*amount, comps, inclusive))
        .collect::<Result<_, _>>()?;

    // 5. Rounded taxes per line and component.
    let mut rounded: Vec<Vec<i128>> = exact.iter().map(|v| vec![0i128; v.len()]).collect();
    match input.tax_rounding_level {
        TaxRoundingLevel::Line => {
            for (l, line) in exact.iter().enumerate() {
                for (i, t) in line.iter().enumerate() {
                    rounded[l][i] = t.round(tax_rounding)?;
                }
            }
        }
        TaxRoundingLevel::Document => {
            // Every (line, component) position carrying each code, in document order.
            let mut codes: Vec<&str> = Vec::new();
            for comps in &line_components {
                for c in comps {
                    if !codes.contains(&c.category.code.as_str()) {
                        codes.push(c.category.code.as_str());
                    }
                }
            }
            for code in codes {
                let mut positions = Vec::new();
                let mut parts = Vec::new();
                let mut sum = Rational::ZERO;
                for (l, comps) in line_components.iter().enumerate() {
                    for (i, c) in comps.iter().enumerate() {
                        if c.category.code == code {
                            positions.push((l, i));
                            parts.push(exact[l][i]);
                            sum = sum.add(&exact[l][i])?;
                        }
                    }
                }
                let total = sum.round(tax_rounding)?;
                for ((l, i), v) in positions.into_iter().zip(apportion(total, &parts)?) {
                    rounded[l][i] = v;
                }
            }
        }
    }

    // 6. Line results and per-code summaries.
    let mut lines = Vec::with_capacity(input.lines.len());
    let mut summaries: Vec<(TaxSummary, i128, i128)> = Vec::new(); // (summary, taxable, tax)
    let (mut subtotal, mut tax_total, mut discount_total) = (0i128, 0i128, 0i128);
    for (l, line) in input.lines.iter().enumerate() {
        let line_tax: i128 = rounded[l].iter().try_fold(0i128, |acc, t| add(acc, *t))?;
        let net = if inclusive { amounts[l] - line_tax } else { amounts[l] };
        if net < 0 {
            return Err(KernelError::invalid(&format!("line {}: tax rounding increment exceeds the line amount", line.id)));
        }
        let mut taxes = Vec::with_capacity(rounded[l].len());
        let mut before_this = 0i128;
        for (i, c) in line_components[l].iter().enumerate() {
            let base = if c.category.compound { add(net, before_this)? } else { net };
            let tax = rounded[l][i];
            before_this = add(before_this, tax)?;
            taxes.push(LineTax {
                code: c.category.code.clone(),
                rate_bp: c.category.rate_bp,
                base: base.to_string(),
                tax: tax.to_string(),
            });
            match summaries.iter_mut().find(|(s, _, _)| s.code == c.category.code) {
                Some((_, taxable, sum)) => {
                    *taxable = add(*taxable, base)?;
                    *sum = add(*sum, tax)?;
                }
                None => summaries.push((
                    TaxSummary { code: c.category.code.clone(), rate_bp: c.category.rate_bp, taxable: String::new(), tax: String::new() },
                    base,
                    tax,
                )),
            }
        }
        subtotal = add(subtotal, net)?;
        tax_total = add(tax_total, line_tax)?;
        discount_total = add(discount_total, line_discounts[l])?;
        lines.push(LineResult {
            id: line.id.clone(),
            gross_before_discount: befores[l].to_string(),
            discount: line_discounts[l].to_string(),
            net: net.to_string(),
            tax: line_tax.to_string(),
            total: add(net, line_tax)?.to_string(),
            taxes,
        });
    }
    let mut taxes: Vec<TaxSummary> = summaries
        .into_iter()
        .map(|(mut s, taxable, tax)| {
            s.taxable = taxable.to_string();
            s.tax = tax.to_string();
            s
        })
        .collect();
    taxes.sort_by(|a, b| a.code.cmp(&b.code));
    Ok(DocumentResult {
        currency: input.currency.clone(),
        lines,
        taxes,
        subtotal: subtotal.to_string(),
        discount_total: discount_total.to_string(),
        tax_total: tax_total.to_string(),
        total: add(subtotal, tax_total)?.to_string(),
    })
}
