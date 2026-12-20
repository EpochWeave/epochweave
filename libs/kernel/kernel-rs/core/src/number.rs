//! Exact numbers. Every number is a reduced fraction of two 128-bit integers, so addition,
//! multiplication and division never lose digits. Rounding happens only where a model asks for it.
//! Results too large for 128 bits raise an error; they are never silently wrong.

use std::cmp::Ordering;
use std::fmt;

use crate::error::EngineError;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct Num {
    n: i128,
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

fn too_large() -> EngineError {
    EngineError::limit("a number became too large to represent exactly (more than 38 digits)")
}

fn ck_mul(a: i128, b: i128) -> Result<i128, EngineError> {
    a.checked_mul(b).ok_or_else(too_large)
}

fn ck_add(a: i128, b: i128) -> Result<i128, EngineError> {
    a.checked_add(b).ok_or_else(too_large)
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
    pub const ZERO: Num = Num { n: 0, d: 1 };
    pub const ONE: Num = Num { n: 1, d: 1 };

    pub fn new(n: i128, d: i128) -> Result<Num, EngineError> {
        if d == 0 {
            return Err(EngineError::eval("division by zero"));
        }
        let g = gcd(n, d);
        let (mut n, mut d) = if g > 1 { (n / g, d / g) } else { (n, d) };
        if d < 0 {
            n = n.checked_neg().ok_or_else(too_large)?;
            d = d.checked_neg().ok_or_else(too_large)?;
        }
        Ok(Num { n, d })
    }

    pub fn int(n: i128) -> Num {
        Num { n, d: 1 }
    }

    pub fn numer(&self) -> i128 {
        self.n
    }

    pub fn denom(&self) -> i128 {
        self.d
    }

    pub fn is_zero(&self) -> bool {
        self.n == 0
    }

    pub fn is_negative(&self) -> bool {
        self.n < 0
    }

    pub fn is_integer(&self) -> bool {
        self.d == 1
    }

    pub fn neg(&self) -> Result<Num, EngineError> {
        Ok(Num { n: self.n.checked_neg().ok_or_else(too_large)?, d: self.d })
    }

    pub fn abs(&self) -> Result<Num, EngineError> {
        if self.n < 0 {
            self.neg()
        } else {
            Ok(*self)
        }
    }

    pub fn add(&self, o: &Num) -> Result<Num, EngineError> {
        let g = gcd(self.d, o.d);
        let l = ck_mul(self.d / g, o.d)?;
        let a = ck_mul(self.n, l / self.d)?;
        let b = ck_mul(o.n, l / o.d)?;
        Num::new(ck_add(a, b)?, l)
    }

    pub fn sub(&self, o: &Num) -> Result<Num, EngineError> {
        self.add(&o.neg()?)
    }

    pub fn mul(&self, o: &Num) -> Result<Num, EngineError> {
        let g1 = gcd(self.n, o.d).max(1);
        let g2 = gcd(o.n, self.d).max(1);
        Num::new(ck_mul(self.n / g1, o.n / g2)?, ck_mul(self.d / g2, o.d / g1)?)
    }

    pub fn div(&self, o: &Num) -> Result<Num, EngineError> {
        if o.n == 0 {
            return Err(EngineError::eval("division by zero"));
        }
        self.mul(&Num::new(o.d, o.n)?)
    }

    pub fn compare(&self, o: &Num) -> Result<Ordering, EngineError> {
        Ok(ck_mul(self.n, o.d)?.cmp(&ck_mul(o.n, self.d)?))
    }

    /// Largest integer not above the value.
    pub fn floor_int(&self) -> i128 {
        self.n.div_euclid(self.d)
    }

    /// Round to an integer with `mode`.
    pub fn round_int(&self, mode: RoundingMode) -> Result<i128, EngineError> {
        let fl = self.floor_int();
        // remainder r = n - fl*d, 0 <= r < d
        let r = self.n.rem_euclid(self.d);
        if r == 0 {
            return Ok(fl);
        }
        let up = fl + 1; // ceiling
        let twice = ck_mul(r, 2)?;
        let half = twice.cmp(&self.d);
        let positive = self.n > 0;
        let toward_zero = if positive { fl } else { up };
        let away = if positive { up } else { fl };
        Ok(match mode {
            RoundingMode::Floor => fl,
            RoundingMode::Ceiling => up,
            RoundingMode::Down => toward_zero,
            RoundingMode::Up => away,
            RoundingMode::HalfUp | RoundingMode::HalfDown | RoundingMode::HalfEven => match half {
                Ordering::Less => fl,
                Ordering::Greater => up,
                Ordering::Equal => match mode {
                    RoundingMode::HalfUp => away,
                    RoundingMode::HalfDown => toward_zero,
                    _ => {
                        if fl.rem_euclid(2) == 0 {
                            fl
                        } else {
                            up
                        }
                    }
                },
            },
        })
    }

    /// Round to a multiple of `increment` (> 0) with `mode`.
    pub fn round_to(&self, increment: &Num, mode: RoundingMode) -> Result<Num, EngineError> {
        if increment.n <= 0 {
            return Err(EngineError::eval("the rounding increment must be greater than zero"));
        }
        let k = self.div(increment)?.round_int(mode)?;
        Num::int(k).mul(increment)
    }

    /// Parse "12", "-3.25", "1/3". Exponents, separators and spaces are rejected.
    pub fn parse(s: &str) -> Result<Num, EngineError> {
        let bad = || EngineError::input(format!("\"{s}\" is not a number; write decimals like \"12.50\" or fractions like \"1/3\""));
        if let Some((a, b)) = s.split_once('/') {
            let n: i128 = parse_int(a).ok_or_else(bad)?;
            let d: i128 = parse_int(b).ok_or_else(bad)?;
            if d == 0 {
                return Err(bad());
            }
            return Num::new(n, d);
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
        if fp.len() > 30 {
            return Err(bad());
        }
        let digits = format!("{ip}{fp}");
        let mut n: i128 = digits.parse().map_err(|_| too_large())?;
        if neg {
            n = -n;
        }
        let d = 10i128.checked_pow(fp.len() as u32).ok_or_else(too_large)?;
        Num::new(n, d)
    }
}

fn parse_int(s: &str) -> Option<i128> {
    let body = s.strip_prefix('-').unwrap_or(s);
    if body.is_empty() || !body.bytes().all(|c| c.is_ascii_digit()) {
        return None;
    }
    s.parse().ok()
}

impl fmt::Display for Num {
    /// Exact decimal when the value has one ("12.5"), otherwise a fraction ("1/3").
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        if self.d == 1 {
            return write!(f, "{}", self.n);
        }
        let mut d = self.d;
        let (mut twos, mut fives) = (0u32, 0u32);
        while d % 2 == 0 {
            d /= 2;
            twos += 1;
        }
        while d % 5 == 0 {
            d /= 5;
            fives += 1;
        }
        let scale = twos.max(fives);
        if d != 1 || scale > 36 {
            return write!(f, "{}/{}", self.n, self.d);
        }
        let factor = 10i128.pow(scale) / self.d;
        let Some(scaled) = self.n.checked_mul(factor) else {
            return write!(f, "{}/{}", self.n, self.d);
        };
        let neg = scaled < 0;
        let digits = scaled.unsigned_abs().to_string();
        let scale = scale as usize;
        let padded = if digits.len() <= scale { format!("{}{}", "0".repeat(scale + 1 - digits.len()), digits) } else { digits };
        let (i, frac) = padded.split_at(padded.len() - scale);
        write!(f, "{}{}.{}", if neg { "-" } else { "" }, i, frac)
    }
}

/// Split `total` (a multiple of `unit`) into parts proportional to `weights`, each a multiple of
/// `unit`, that add up to exactly `total`. Largest remainder method; ties go to the earliest part.
pub fn allocate(total: &Num, weights: &[Num], unit: &Num) -> Result<Vec<Num>, EngineError> {
    if unit.n <= 0 {
        return Err(EngineError::eval("ALLOCATE: the unit must be greater than zero"));
    }
    let units = total.div(unit)?;
    if !units.is_integer() {
        return Err(EngineError::eval(format!("ALLOCATE: the total {total} is not a multiple of the unit {unit}; round it first")));
    }
    if weights.iter().any(|w| w.is_negative()) {
        return Err(EngineError::eval("ALLOCATE: weights must not be negative"));
    }
    let mut sum = Num::ZERO;
    for w in weights {
        sum = sum.add(w)?;
    }
    if weights.is_empty() {
        return if total.is_zero() { Ok(vec![]) } else { Err(EngineError::eval("ALLOCATE: no weights to allocate to")) };
    }
    if sum.is_zero() {
        return if total.is_zero() {
            Ok(vec![Num::ZERO; weights.len()])
        } else {
            Err(EngineError::eval("ALLOCATE: all weights are zero"))
        };
    }
    let target = units.numer();
    let sign = if target < 0 { -1 } else { 1 };
    let abs_target = Num::int(target.abs());
    let mut base = Vec::with_capacity(weights.len());
    let mut rema = Vec::with_capacity(weights.len());
    let mut given: i128 = 0;
    for w in weights {
        let share = abs_target.mul(w)?.div(&sum)?;
        let fl = share.floor_int();
        given = ck_add(given, fl)?;
        rema.push(share.sub(&Num::int(fl))?);
        base.push(fl);
    }
    let mut left = target.abs() - given;
    let mut order: Vec<usize> = (0..weights.len()).collect();
    let mut cmp_err = None;
    order.sort_by(|&a, &b| match rema[b].compare(&rema[a]) {
        Ok(o) => o.then(a.cmp(&b)),
        Err(e) => {
            cmp_err = Some(e);
            Ordering::Equal
        }
    });
    if let Some(e) = cmp_err {
        return Err(e);
    }
    for &i in &order {
        if left == 0 {
            break;
        }
        base[i] += 1;
        left -= 1;
    }
    base.into_iter().map(|k| Num::int(k * sign).mul(unit)).collect()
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
    fn overflow_is_an_error() {
        let big = Num::int(i128::MAX / 2);
        assert!(big.mul(&Num::int(4)).is_err());
    }
}
