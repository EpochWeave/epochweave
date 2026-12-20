//! Property tests for document calculation: invariants that must hold for any input.

use ew_kernel_core::rounding::{Rounding, RoundingMode};
use ew_kernel_core::tax::{compute_document, DocumentInput, DocumentLineInput, TaxCategory, TaxRoundingLevel};
use proptest::prelude::*;

fn categories() -> Vec<TaxCategory> {
    vec![
        TaxCategory { code: "A".into(), rate_bp: 1700, compound: false },
        TaxCategory { code: "B".into(), rate_bp: 150, compound: false },
        TaxCategory { code: "C".into(), rate_bp: 1000, compound: true },
        TaxCategory { code: "Z".into(), rate_bp: 0, compound: false },
    ]
}

fn mode() -> impl Strategy<Value = RoundingMode> {
    prop_oneof![
        Just(RoundingMode::HalfUp),
        Just(RoundingMode::HalfEven),
        Just(RoundingMode::Down),
        Just(RoundingMode::Up),
        Just(RoundingMode::Floor),
        Just(RoundingMode::Ceiling),
    ]
}

fn line() -> impl Strategy<Value = DocumentLineInput> {
    (1i64..50_000, 0i64..5_000_000, prop::sample::subsequence(vec!["A", "B", "C", "Z"], 1..=3), prop::option::of(0i64..=10_000)).prop_map(
        |(qty, price, codes, discount_bp)| DocumentLineInput {
            id: format!("L{qty}-{price}"),
            quantity: qty.to_string(),
            unit_price: price.to_string(),
            tax_code: None,
            tax_codes: Some(codes.into_iter().map(String::from).collect()),
            discount_bp,
            discount_amount: None,
        },
    )
}

fn document() -> impl Strategy<Value = DocumentInput> {
    (prop::collection::vec(line(), 1..8), any::<bool>(), mode(), any::<bool>()).prop_map(|(lines, inclusive, mode, doc_level)| {
        DocumentInput {
            currency: "XTS".into(),
            prices_include_tax: inclusive,
            lines,
            tax_categories: categories(),
            document_discount: None,
            rounding: Rounding { mode, increment: None },
            amount_rounding: None,
            tax_rounding_level: if doc_level { TaxRoundingLevel::Document } else { TaxRoundingLevel::Line },
        }
    })
}

fn n(s: &str) -> i128 {
    s.parse().expect("integer string")
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(2000))]

    #[test]
    fn totals_are_the_sum_of_lines(doc in document()) {
        let r = compute_document(&doc).expect("valid document");
        let nets: i128 = r.lines.iter().map(|l| n(&l.net)).sum();
        let taxes: i128 = r.lines.iter().map(|l| n(&l.tax)).sum();
        let discounts: i128 = r.lines.iter().map(|l| n(&l.discount)).sum();
        prop_assert_eq!(n(&r.subtotal), nets);
        prop_assert_eq!(n(&r.tax_total), taxes);
        prop_assert_eq!(n(&r.discount_total), discounts);
        prop_assert_eq!(n(&r.total), nets + taxes);
        let by_code: i128 = r.taxes.iter().map(|t| n(&t.tax)).sum();
        prop_assert_eq!(by_code, taxes);
    }

    #[test]
    fn lines_are_consistent(doc in document()) {
        let r = compute_document(&doc).expect("valid document");
        for l in &r.lines {
            let before = n(&l.gross_before_discount);
            let discount = n(&l.discount);
            prop_assert!(discount >= 0 && discount <= before);
            prop_assert!(n(&l.net) >= 0);
            prop_assert!(l.taxes.iter().all(|t| n(&t.tax) >= 0));
            let component_sum: i128 = l.taxes.iter().map(|t| n(&t.tax)).sum();
            prop_assert_eq!(component_sum, n(&l.tax));
            prop_assert_eq!(n(&l.total), n(&l.net) + n(&l.tax));
            if doc.prices_include_tax {
                // Inclusive prices always reconstruct exactly.
                prop_assert_eq!(n(&l.total), before - discount);
            } else {
                prop_assert_eq!(n(&l.net), before - discount);
            }
        }
    }

    #[test]
    fn document_rounding_stays_within_one_unit_per_line_of_line_rounding(doc in document()) {
        let mut line_level = doc.clone();
        line_level.tax_rounding_level = TaxRoundingLevel::Line;
        let mut doc_level = doc.clone();
        doc_level.tax_rounding_level = TaxRoundingLevel::Document;
        let a = compute_document(&line_level).expect("valid");
        let b = compute_document(&doc_level).expect("valid");
        let positions: i128 = doc.lines.iter().map(|l| l.tax_codes.as_ref().map_or(1, |c| c.len() as i128)).sum();
        let diff = (n(&a.tax_total) - n(&b.tax_total)).abs();
        prop_assert!(diff <= positions, "diff {} over {} positions", diff, positions);
    }

    #[test]
    fn results_are_deterministic(doc in document()) {
        prop_assert_eq!(compute_document(&doc).expect("valid"), compute_document(&doc).expect("valid"));
    }
}
