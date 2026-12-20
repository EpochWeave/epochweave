//! Exact non-negative-denominator fractions over i128, for amounts that must not be rounded until
//! the caller's rounding rule says so (document-level tax, compound tax bases, inclusive splits).
//! Every operation is overflow-checked and returns a [`KernelError`] instead of panicking.

use std::cmp::Ordering;

use crate::num::{add, mul};
use crate::rounding::Rounding;
use crate::KernelError;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Rational {
    n: i128,
    /// Always positive.
    d: i128,
}

fn gcd(mut a: i128, mut b: i128) -> i128 {
    a = a.abs();
    b = b.abs();
    while b != 0 {
        let t = a % b;
        a = b;
        b = t;
    }
    a
}

impl Rational {
    pub const ZERO: Rational = Rational { n: 0, d: 1 };

    pub fn new(n: i128, d: i128) -> Result<Self, KernelError> {
        if d == 0 {
            return Err(KernelError::invalid("division by zero"));
        }
        let (n, d) = if d < 0 { (n.checked_neg().ok_or_else(overflow)?, d.checked_neg().ok_or_else(overflow)?) } else { (n, d) };
        let g = gcd(n, d).max(1);
        Ok(Self { n: n / g, d: d / g })
    }

    pub fn from_int(n: i128) -> Self {
        Self { n, d: 1 }
    }

    pub fn numer(&self) -> i128 {
        self.n
    }

    pub fn denom(&self) -> i128 {
        self.d
    }

    pub fn add(&self, o: &Rational) -> Result<Self, KernelError> {
        let g = gcd(self.d, o.d).max(1);
        let left = mul(self.n, o.d / g)?;
        let right = mul(o.n, self.d / g)?;
        Rational::new(add(left, right)?, mul(self.d / g, o.d)?)
    }

    pub fn mul(&self, o: &Rational) -> Result<Self, KernelError> {
        // Cross-reduce first to keep numbers small.
        let g1 = gcd(self.n, o.d).max(1);
        let g2 = gcd(o.n, self.d).max(1);
        Rational::new(mul(self.n / g1, o.n / g2)?, mul(self.d / g2, o.d / g1)?)
    }

    pub fn div(&self, o: &Rational) -> Result<Self, KernelError> {
        if o.n == 0 {
            return Err(KernelError::invalid("division by zero"));
        }
        self.mul(&Rational::new(o.d, o.n)?)
    }

    /// Largest integer not greater than the value.
    pub fn floor(&self) -> i128 {
        self.n.div_euclid(self.d)
    }

    /// The fractional part, in [0, 1).
    pub fn fract(&self) -> Result<Self, KernelError> {
        Rational::new(self.n.rem_euclid(self.d), self.d)
    }

    pub fn cmp_exact(&self, o: &Rational) -> Result<Ordering, KernelError> {
        Ok(mul(self.n, o.d)?.cmp(&mul(o.n, self.d)?))
    }

    /// Round with the caller's rounding rule.
    pub fn round(&self, rounding: &Rounding) -> Result<i128, KernelError> {
        rounding.div(self.n, self.d)
    }
}

fn overflow() -> KernelError {
    KernelError::invalid("arithmetic overflow")
}

/// Split the integer `target` over exact `parts` (largest-remainder method), so the results sum to
/// exactly `target` and each result is as close to its exact part as possible. Ties go to the
/// earliest index, so the result is deterministic. Results never go below zero when all parts are
/// non-negative.
pub fn apportion(target: i128, parts: &[Rational]) -> Result<Vec<i128>, KernelError> {
    if parts.is_empty() {
        return if target == 0 { Ok(vec![]) } else { Err(KernelError::invalid("nothing to apportion over")) };
    }
    let mut out: Vec<i128> = parts.iter().map(Rational::floor).collect();
    let mut remaining = target;
    for v in &out {
        remaining = remaining.checked_sub(*v).ok_or_else(overflow)?;
    }
    let fracs = parts.iter().map(Rational::fract).collect::<Result<Vec<_>, _>>()?;
    // Indices ordered by fractional part, largest first; stable so ties keep index order.
    let mut order: Vec<usize> = (0..parts.len()).collect();
    let mut cmp_err = None;
    order.sort_by(|&a, &b| match fracs[b].cmp_exact(&fracs[a]) {
        Ok(o) => o,
        Err(e) => {
            cmp_err = Some(e);
            Ordering::Equal
        }
    });
    if let Some(e) = cmp_err {
        return Err(e);
    }
    if remaining > 0 {
        let mut i = 0usize;
        while remaining > 0 {
            out[order[i % order.len()]] += 1;
            remaining -= 1;
            i += 1;
        }
    } else if remaining < 0 {
        // Take back from the smallest fractional parts first, never below zero.
        let mut guard = 0usize;
        let mut i = 0usize;
        while remaining < 0 {
            let idx = order[order.len() - 1 - (i % order.len())];
            if out[idx] > 0 {
                out[idx] -= 1;
                remaining += 1;
                guard = 0;
            } else {
                guard += 1;
                if guard > order.len() {
                    return Err(KernelError::invalid("cannot apportion a negative remainder"));
                }
            }
            i += 1;
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn r(n: i128, d: i128) -> Rational {
        Rational::new(n, d).unwrap()
    }

    #[test]
    fn arithmetic_is_exact() {
        assert_eq!(r(1, 3).add(&r(1, 6)).unwrap(), r(1, 2));
        assert_eq!(r(2, 3).mul(&r(3, 4)).unwrap(), r(1, 2));
        assert_eq!(r(1, 2).div(&r(1, 4)).unwrap(), r(2, 1));
        assert_eq!(r(-7, 2).floor(), -4);
        assert_eq!(r(-7, 2).fract().unwrap(), r(1, 2));
    }

    #[test]
    fn apportion_sums_to_target() {
        let parts = [r(10, 3), r(10, 3), r(10, 3)];
        assert_eq!(apportion(10, &parts).unwrap(), vec![4, 3, 3]);
        // Rounding the total down by more than the fractions: taken from the smallest fractions.
        assert_eq!(apportion(5, &[r(34, 10), r(34, 10)]).unwrap(), vec![3, 2]);
        assert_eq!(apportion(0, &[r(0, 1), r(0, 1)]).unwrap(), vec![0, 0]);
    }
}
