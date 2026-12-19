//! Rounding as a parameter. Callers (rules) choose the mode and the increment; the kernel applies it.

use serde::Deserialize;

use crate::num::mul;
use crate::KernelError;

#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum RoundingMode {
    /// Half away from zero.
    #[default]
    HalfUp,
    /// Half to even (banker's rounding).
    HalfEven,
    /// Toward zero.
    Down,
    /// Away from zero.
    Up,
    /// Toward negative infinity.
    Floor,
    /// Toward positive infinity.
    Ceiling,
}

/// Rounding parameters: mode, and the increment in minor units the result must be a multiple of
/// (1 = nearest minor unit, 100 = nearest whole unit for a 2-decimal currency, 5 = nearest 5).
#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Rounding {
    #[serde(default)]
    pub mode: RoundingMode,
    #[serde(default)]
    pub increment: Option<String>,
}

impl Default for Rounding {
    fn default() -> Self {
        Self { mode: RoundingMode::HalfUp, increment: None }
    }
}

impl Rounding {
    fn increment_value(&self) -> Result<i128, KernelError> {
        match &self.increment {
            None => Ok(1),
            Some(s) => {
                let v = crate::num::parse_int("rounding.increment", s)?;
                if v <= 0 {
                    return Err(KernelError::invalid("rounding.increment must be positive"));
                }
                Ok(v)
            }
        }
    }

    /// Round the exact rational `numerator / denominator` to a multiple of the increment.
    pub fn div(&self, numerator: i128, denominator: i128) -> Result<i128, KernelError> {
        let inc = self.increment_value()?;
        let d = mul(denominator, inc)?;
        Ok(mul(round_div(numerator, d, self.mode)?, inc)?)
    }

    /// Round an integer amount to the increment.
    pub fn apply(&self, amount: i128) -> Result<i128, KernelError> {
        self.div(amount, 1)
    }
}

/// Integer division of `n / d` rounded with `mode`.
pub fn round_div(n: i128, d: i128, mode: RoundingMode) -> Result<i128, KernelError> {
    if d == 0 {
        return Err(KernelError::invalid("division by zero"));
    }
    let (n, d) = if d < 0 { (-n, -d) } else { (n, d) };
    let q = n.div_euclid(d); // floor
    let r = n.rem_euclid(d); // 0 <= r < d
    if r == 0 {
        return Ok(q);
    }
    let twice = r * 2;
    let rounded = match mode {
        RoundingMode::Floor => q,
        RoundingMode::Ceiling => q + 1,
        RoundingMode::Down => {
            if n >= 0 {
                q
            } else {
                q + 1
            }
        }
        RoundingMode::Up => {
            if n >= 0 {
                q + 1
            } else {
                q
            }
        }
        RoundingMode::HalfUp => {
            if twice > d || (twice == d && n >= 0) {
                q + 1
            } else {
                q
            }
        }
        RoundingMode::HalfEven => {
            if twice > d || (twice == d && q.rem_euclid(2) != 0) {
                q + 1
            } else {
                q
            }
        }
    };
    Ok(rounded)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn modes() {
        use RoundingMode::*;
        let cases = [
            (5, 2, HalfUp, 3),
            (-5, 2, HalfUp, -3),
            (5, 2, HalfEven, 2),
            (7, 2, HalfEven, 4),
            (-5, 2, HalfEven, -2),
            (7, 3, Down, 2),
            (-7, 3, Down, -2),
            (7, 3, Up, 3),
            (-7, 3, Up, -3),
            (-7, 3, Floor, -3),
            (-7, 3, Ceiling, -2),
            (4, 3, HalfUp, 1),
        ];
        for (n, d, m, want) in cases {
            assert_eq!(round_div(n, d, m).unwrap(), want, "{n}/{d} {m:?}");
        }
    }

    #[test]
    fn increments() {
        let r = Rounding { mode: RoundingMode::HalfUp, increment: Some("5".into()) };
        assert_eq!(r.div(16042, 100).unwrap(), 160);
        assert_eq!(r.apply(163).unwrap(), 165);
    }
}
