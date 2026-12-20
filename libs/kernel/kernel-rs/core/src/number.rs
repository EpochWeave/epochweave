//! Exact numbers. Every number is a reduced fraction of two 128-bit integers, so addition,
//! multiplication and division never lose digits. Rounding happens only where a model asks for it.
//! Results too large for 128 bits raise an error; they are never silently wrong.

use std::cmp::Ordering;
use std::fmt;

use num_bigint::{BigInt, Sign};
use num_integer::Integer;
use num_traits::{One, Signed, ToPrimitive, Zero};

use crate::error::EngineError;

/// Largest numerator plus denominator size, in bits (about 1,200 decimal digits). Beyond it a
/// calculation stops with a LIMIT error instead of exhausting memory.
pub const MAX_BITS: u64 = 4096;

/// An exact rational number of any size, always reduced, denominator positive.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct Num {
    n: BigInt,
    d: BigInt,
}

fn too_large() -> EngineError {
    EngineError::limit("a number became too large to represent exactly (more than about 1,200 digits)")
}

/// How a value is rounded to a multiple of an increment.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RoundingMode {
    /// Nearest; halves away from zero.
    HalfUp,
    /// Nearest; halves to the even multiple.
    HalfEven,
    /// Nearest; halves toward zero.
    HalfDown,
    /// Away from zero.
    Up,
    /// Toward zero.
    Down,
    /// Toward positive infinity.
    Ceiling,
    /// Toward negative infinity.
    Floor,
}

impl RoundingMode {
    pub const NAMES: [&'static str; 7] = ["half-up", "half-even", "half-down", "up", "down", "ceiling", "floor"];

    pub fn parse(s: &str) -> Option<Self> {
        Some(match s.to_ascii_lowercase().replace('_', "-").as_str() {
            "half-up" => Self::HalfUp,
            "half-even" => Self::HalfEven,
            "half-down" => Self::HalfDown,
            "up" => Self::Up,
            "down" => Self::Down,
            "ceiling" => Self::Ceiling,
            "floor" => Self::Floor,
            _ => return None,
        })
    }
}

impl Num {
    pub fn zero() -> Num {
        Num { n: BigInt::zero(), d: BigInt::one() }
    }

    pub fn one() -> Num {
        Num { n: BigInt::one(), d: BigInt::one() }
    }

    fn from_big(n: BigInt, d: BigInt) -> Result<Num, EngineError> {
        if d.is_zero() {
            return Err(EngineError::eval("division by zero"));
        }
        let g = n.gcd(&d);
        let (mut n, mut d) = if g.is_one() || g.is_zero() { (n, d) } else { (n / &g, d / &g) };
        if d.is_negative() {
            n = -n;
            d = -d;
        }
        if n.bits() + d.bits() > MAX_BITS {
            return Err(too_large());
        }
        Ok(Num { n, d })
    }

    pub fn new(n: i128, d: i128) -> Result<Num, EngineError> {
        Num::from_big(BigInt::from(n), BigInt::from(d))
    }

    pub fn int(n: i128) -> Num {
        Num { n: BigInt::from(n), d: BigInt::one() }
    }

    pub fn is_zero(&self) -> bool {
        self.n.is_zero()
    }

    pub fn is_negative(&self) -> bool {
        self.n.is_negative()
    }

    pub fn is_integer(&self) -> bool {
        self.d.is_one()
    }

    /// The value as an i64 when it is a whole number that fits.
    pub fn to_i64(&self) -> Option<i64> {
        if self.is_integer() {
            self.n.to_i64()
        } else {
            None
        }
    }

    pub fn neg(&self) -> Result<Num, EngineError> {
        Ok(Num { n: -&self.n, d: self.d.clone() })
    }

    pub fn abs(&self) -> Result<Num, EngineError> {
        Ok(Num { n: self.n.abs(), d: self.d.clone() })
    }

    pub fn add(&self, o: &Num) -> Result<Num, EngineError> {
        if self.d == o.d {
            return Num::from_big(&self.n + &o.n, self.d.clone());
        }
        Num::from_big(&self.n * &o.d + &o.n * &self.d, &self.d * &o.d)
    }

    pub fn sub(&self, o: &Num) -> Result<Num, EngineError> {
        self.add(&o.neg()?)
    }

    pub fn mul(&self, o: &Num) -> Result<Num, EngineError> {
        Num::from_big(&self.n * &o.n, &self.d * &o.d)
    }

    pub fn div(&self, o: &Num) -> Result<Num, EngineError> {
        if o.n.is_zero() {
            return Err(EngineError::eval("division by zero"));
        }
        Num::from_big(&self.n * &o.d, &self.d * &o.n)
    }

    pub fn compare(&self, o: &Num) -> Result<Ordering, EngineError> {
        Ok((&self.n * &o.d).cmp(&(&o.n * &self.d)))
    }

    /// Largest integer not above the value.
    pub fn floor_int(&self) -> BigInt {
        self.n.div_floor(&self.d)
    }

    /// Round to an integer with `mode`.
    pub fn round_int(&self, mode: RoundingMode) -> BigInt {
        let fl = self.floor_int();
        let r = &self.n - &fl * &self.d; // 0 <= r < d
        if r.is_zero() {
            return fl;
        }
        let up: BigInt = &fl + BigInt::one();
        let positive = self.n.is_positive();
        let (toward_zero, away) = if positive { (fl.clone(), up.clone()) } else { (up.clone(), fl.clone()) };
        match mode {
            RoundingMode::Floor => fl,
            RoundingMode::Ceiling => up,
            RoundingMode::Down => toward_zero,
            RoundingMode::Up => away,
            RoundingMode::HalfUp | RoundingMode::HalfDown | RoundingMode::HalfEven => match (&r * BigInt::from(2)).cmp(&self.d) {
                Ordering::Less => fl,
                Ordering::Greater => up,
                Ordering::Equal => match mode {
                    RoundingMode::HalfUp => away,
                    RoundingMode::HalfDown => toward_zero,
                    _ => {
                        if fl.is_even() {
                            fl
                        } else {
                            up
                        }
                    }
                },
            },
        }
    }

    /// Round to a multiple of `increment` (> 0) with `mode`.
    pub fn round_to(&self, increment: &Num, mode: RoundingMode) -> Result<Num, EngineError> {
        if !increment.n.is_positive() {
            return Err(EngineError::eval("the rounding increment must be greater than zero"));
        }
        let k = self.div(increment)?.round_int(mode);
        Num::from_big(k, BigInt::one())?.mul(increment)
    }

    /// Parse "12", "-3.25", "1/3". Exponents, separators and spaces are rejected.
    pub fn parse(s: &str) -> Result<Num, EngineError> {
        let bad = || EngineError::input(format!("\"{s}\" is not a number; write decimals like \"12.50\" or fractions like \"1/3\""));
        if s.len() > 2000 {
            return Err(too_large());
        }
        let int = |t: &str| -> Option<BigInt> {
            let body = t.strip_prefix('-').unwrap_or(t);
            if body.is_empty() || !body.bytes().all(|c| c.is_ascii_digit()) {
                return None;
            }
            t.parse().ok()
        };
        if let Some((a, b)) = s.split_once('/') {
            let n = int(a).ok_or_else(bad)?;
            let d = int(b).ok_or_else(bad)?;
            if d.is_zero() {
                return Err(bad());
            }
            return Num::from_big(n, d);
        }
        let (neg, body) = match s.strip_prefix('-') {
            Some(rest) => (true, rest),
            None => (false, s),
        };
        let (ip, fp) = match body.split_once('.') {
            Some((i, f)) => (i, f),
            None => (body, ""),
        };
        if ip.is_empty() || !ip.bytes().all(|c| c.is_ascii_digit()) || !fp.bytes().all(|c| c.is_ascii_digit()) || (body.contains('.') && fp.is_empty()) {
            return Err(bad());
        }
        let mut n: BigInt = format!("{ip}{fp}").parse().map_err(|_| bad())?;
        if neg {
            n = -n;
        }
        Num::from_big(n, num_traits::pow(BigInt::from(10), fp.len()))
    }
}

impl fmt::Display for Num {
    /// Exact decimal when the value has one ("12.5"), otherwise a fraction ("1/3").
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        if self.d.is_one() {
            return write!(f, "{}", self.n);
        }
        let mut d = self.d.clone();
        let (mut twos, mut fives) = (0usize, 0usize);
        let two = BigInt::from(2);
        let five = BigInt::from(5);
        while d.is_multiple_of(&two) {
            d /= &two;
            twos += 1;
        }
        while d.is_multiple_of(&five) {
            d /= &five;
            fives += 1;
        }
        if !d.is_one() {
            return write!(f, "{}/{}", self.n, self.d);
        }
        let scale = twos.max(fives);
        let scaled = &self.n * (num_traits::pow(BigInt::from(10), scale) / &self.d);
        let neg = scaled.sign() == Sign::Minus;
        let digits = scaled.abs().to_string();
        let padded = if digits.len() <= scale { format!("{}{}", "0".repeat(scale + 1 - digits.len()), digits) } else { digits };
        let (i, frac) = padded.split_at(padded.len() - scale);
        write!(f, "{}{}.{}", if neg { "-" } else { "" }, i, frac)
    }
}

/// Split `total` (a multiple of `unit`) into parts proportional to `weights`, each a multiple of
/// `unit`, that add up to exactly `total`. Largest remainder method; ties go to the earliest part.
pub fn allocate(total: &Num, weights: &[Num], unit: &Num) -> Result<Vec<Num>, EngineError> {
    if !unit.n.is_positive() {
        return Err(EngineError::eval("ALLOCATE: the unit must be greater than zero"));
    }
    let units = total.div(unit)?;
    if !units.is_integer() {
        return Err(EngineError::eval(format!("ALLOCATE: the total {total} is not a multiple of the unit {unit}; round it first")));
    }
    if weights.iter().any(|w| w.is_negative()) {
        return Err(EngineError::eval("ALLOCATE: weights must not be negative"));
    }
    if weights.is_empty() {
        return if total.is_zero() { Ok(vec![]) } else { Err(EngineError::eval("ALLOCATE: no weights to allocate to")) };
    }
    let mut sum = Num::zero();
    for w in weights {
        sum = sum.add(w)?;
    }
    if sum.is_zero() {
        return if total.is_zero() { Ok(vec![Num::zero(); weights.len()]) } else { Err(EngineError::eval("ALLOCATE: all weights are zero")) };
    }
    let negative = units.is_negative();
    let target = units.abs()?;
    let mut base: Vec<BigInt> = Vec::with_capacity(weights.len());
    let mut rema: Vec<Num> = Vec::with_capacity(weights.len());
    let mut given = BigInt::zero();
    for w in weights {
        let share = target.mul(w)?.div(&sum)?;
        let fl = share.floor_int();
        given += &fl;
        rema.push(share.sub(&Num::from_big(fl.clone(), BigInt::one())?)?);
        base.push(fl);
    }
    let mut left = target.floor_int() - given;
    let mut order: Vec<usize> = (0..weights.len()).collect();
    order.sort_by(|&a, &b| rema[b].compare(&rema[a]).unwrap_or(Ordering::Equal).then(a.cmp(&b)));
    for &i in &order {
        if left.is_zero() {
            break;
        }
        base[i] += BigInt::one();
        left -= BigInt::one();
    }
    base.into_iter()
        .map(|k| {
            let k = if negative { -k } else { k };
            Num::from_big(k, BigInt::one())?.mul(unit)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn n(s: &str) -> Num {
        Num::parse(s).unwrap()
    }

    #[test]
    fn exact_arithmetic_and_display() {
        assert_eq!(n("0.1").add(&n("0.2")).unwrap(), n("0.3"));
        assert_eq!(n("1").div(&n("3")).unwrap().to_string(), "1/3");
        assert_eq!(n("1").div(&n("8")).unwrap().to_string(), "0.125");
        assert_eq!(n("-0.05").to_string(), "-0.05");
        assert_eq!(n("12.50").to_string(), "12.5");
        assert!(Num::parse("1e3").is_err());
        assert!(Num::parse("1.").is_err());
        assert!(Num::parse(".5").is_err());
    }

    #[test]
    fn rounding_modes() {
        let c = n("0.01");
        let cases = [
            ("2.345", RoundingMode::HalfUp, "2.35"),
            ("2.345", RoundingMode::HalfEven, "2.34"),
            ("2.355", RoundingMode::HalfEven, "2.36"),
            ("2.345", RoundingMode::HalfDown, "2.34"),
            ("-2.345", RoundingMode::HalfUp, "-2.35"),
            ("-2.341", RoundingMode::Floor, "-2.35"),
            ("-2.349", RoundingMode::Ceiling, "-2.34"),
            ("2.341", RoundingMode::Up, "2.35"),
            ("-2.349", RoundingMode::Down, "-2.34"),
        ];
        for (v, m, want) in cases {
            assert_eq!(n(v).round_to(&c, m).unwrap(), n(want), "{v} {m:?}");
        }
        assert_eq!(n("12.3").round_to(&n("0.05"), RoundingMode::HalfUp).unwrap(), n("12.3"));
        assert_eq!(n("12.33").round_to(&n("5"), RoundingMode::HalfUp).unwrap(), n("10"));
    }

    #[test]
    fn allocation_sums_exactly() {
        let parts = allocate(&n("1.00"), &[n("1"), n("1"), n("1")], &n("0.01")).unwrap();
        assert_eq!(parts, vec![n("0.34"), n("0.33"), n("0.33")]);
        let neg = allocate(&n("-0.05"), &[n("1"), n("1")], &n("0.01")).unwrap();
        assert_eq!(neg, vec![n("-0.03"), n("-0.02")]);
        assert!(allocate(&n("1.005"), &[n("1")], &n("0.01")).is_err());
    }

    #[test]
    fn large_numbers_stay_exact() {
        let big = Num::int(i128::MAX);
        let squared = big.mul(&big).unwrap();
        assert_eq!(squared.div(&big).unwrap(), big);
        assert_eq!(n("123456789012345678901234567890123456789012.5").to_string(), "123456789012345678901234567890123456789012.5");
    }

    #[test]
    fn runaway_size_is_a_limit_error() {
        let mut x = Num::int(i128::MAX);
        let mut failed = false;
        for _ in 0..40 {
            match x.mul(&x) {
                Ok(y) => x = y,
                Err(e) => {
                    assert_eq!(e.code, crate::error::ErrorCode::Limit);
                    failed = true;
                    break;
                }
            }
        }
        assert!(failed);
    }
}
