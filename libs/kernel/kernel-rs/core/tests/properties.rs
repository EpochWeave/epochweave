//! Property tests for the exact-number core and the invariants models rely on.

use ew_kernel_core::number::{allocate, Num, RoundingMode};
use proptest::prelude::*;

fn num() -> impl Strategy<Value = Num> {
    (-1_000_000_000i64..1_000_000_000, 0u32..6).prop_map(|(n, scale)| Num::new(n as i128, 10i128.pow(scale)).expect("valid"))
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(2000))]

    #[test]
    fn display_then_parse_is_identity(a in num()) {
        prop_assert_eq!(Num::parse(&a.to_string()).expect("parses"), a);
    }

    #[test]
    fn addition_is_exact(a in num(), b in num()) {
        prop_assert_eq!(a.add(&b).unwrap().sub(&b).unwrap(), a);
    }

    #[test]
    fn division_then_multiplication_is_exact(a in num(), b in num().prop_filter("non-zero", |b| !b.is_zero())) {
        prop_assert_eq!(a.div(&b).unwrap().mul(&b).unwrap(), a);
    }

    #[test]
    fn rounding_stays_within_one_increment(a in num(), mode in 0usize..7) {
        let m = RoundingMode::parse(RoundingMode::NAMES[mode]).expect("mode");
        let inc = Num::parse("0.01").unwrap();
        let r = a.round_to(&inc, m).unwrap();
        prop_assert!(r.sub(&a).unwrap().abs().unwrap().compare(&inc).unwrap() == std::cmp::Ordering::Less);
        prop_assert!(r.div(&inc).unwrap().is_integer());
    }

    #[test]
    fn allocation_always_adds_up(cents in -10_000_000i64..10_000_000, weights in prop::collection::vec(0i64..1000, 1..20)) {
        prop_assume!(weights.iter().any(|w| *w > 0));
        let unit = Num::parse("0.01").unwrap();
        let total = Num::new(cents as i128, 100).unwrap();
        let ws: Vec<Num> = weights.iter().map(|w| Num::int(*w as i128)).collect();
        let parts = allocate(&total, &ws, &unit).unwrap();
        let mut sum = Num::zero();
        for (p, w) in parts.iter().zip(&weights) {
            if *w == 0 { prop_assert!(p.is_zero()); }
            prop_assert!(p.div(&unit).unwrap().is_integer());
            sum = sum.add(p).unwrap();
        }
        prop_assert_eq!(sum, total);
    }
}
