//! Exact integer arithmetic helpers. Money is i128 minor units; quantities are i128 thousandths
//! ("milli-units", 3 decimal places). Nothing here ever touches floating point.

use crate::KernelError;

/// Quantities carry 3 decimal places: 1.5 kg = 1500.
pub const QTY_SCALE: i128 = 1000;
/// Rates are basis points: 100 = 1%.
pub const BP_SCALE: i128 = 10_000;

pub fn mul(a: i128, b: i128) -> Result<i128, KernelError> {
    a.checked_mul(b).ok_or_else(|| KernelError::invalid("arithmetic overflow"))
}

pub fn add(a: i128, b: i128) -> Result<i128, KernelError> {
    a.checked_add(b).ok_or_else(|| KernelError::invalid("arithmetic overflow"))
}

/// Parse an integer carried as a JSON string ("120050"). Strings keep JavaScript from rounding.
pub fn parse_int(field: &str, s: &str) -> Result<i128, KernelError> {
    s.trim()
        .parse::<i128>()
        .map_err(|_| KernelError::invalid(&format!("{field}: expected an integer string, got {s:?}")))
}

/// Split `total` into parts proportional to `weights`, exactly (largest-remainder method).
/// The parts always sum to `total`. Ties go to the earliest index, so the result is deterministic.
pub fn allocate(total: i128, weights: &[i128]) -> Result<Vec<i128>, KernelError> {
    if weights.is_empty() {
        return Err(KernelError::invalid("allocate: no weights"));
    }
    if weights.iter().any(|w| *w < 0) {
        return Err(KernelError::invalid("allocate: negative weight"));
    }
    let sum: i128 = weights.iter().try_fold(0i128, |acc, w| add(acc, *w))?;
    if sum == 0 {
        // Nothing to weigh by: split evenly.
        let even = vec![1i128; weights.len()];
        return allocate(total, &even);
    }
    let sign = if total < 0 { -1 } else { 1 };
    let abs_total = total.abs();
    let mut parts = Vec::with_capacity(weights.len());
    let mut remainders = Vec::with_capacity(weights.len());
    let mut assigned: i128 = 0;
    for (i, w) in weights.iter().enumerate() {
        let num = mul(abs_total, *w)?;
        parts.push(num / sum);
        remainders.push((num % sum, i));
        assigned += num / sum;
    }
    let mut left = abs_total - assigned;
    remainders.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.cmp(&b.1)));
    for (_, i) in remainders {
        if left == 0 {
            break;
        }
        parts[i] += 1;
        left -= 1;
    }
    Ok(parts.into_iter().map(|p| p * sign).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allocation_sums_exactly() {
        let parts = allocate(100, &[1, 1, 1]).unwrap();
        assert_eq!(parts, vec![34, 33, 33]);
        assert_eq!(allocate(-100, &[1, 1, 1]).unwrap().iter().sum::<i128>(), -100);
        assert_eq!(allocate(10, &[0, 0]).unwrap(), vec![5, 5]);
    }
}
