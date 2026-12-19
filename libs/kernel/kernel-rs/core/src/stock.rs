//! Stock costing: FIFO layers and moving weighted average. Inventory value is kept exact, so
//! value == sum(receipt costs) - sum(issue costs) always holds; the ledger posts the same numbers.

use serde::{Deserialize, Serialize};

use crate::num::{add, mul, parse_int, QTY_SCALE};
use crate::rounding::Rounding;
use crate::KernelError;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum Movement {
    /// Goods in at a unit cost (minor units per whole unit).
    #[serde(rename = "receipt", rename_all = "camelCase")]
    Receipt { id: String, quantity: String, unit_cost: String },
    /// Goods out; the kernel computes the cost.
    #[serde(rename = "issue", rename_all = "camelCase")]
    Issue { id: String, quantity: String },
}

#[derive(Debug, Clone, Copy, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum CostingMethod {
    Fifo,
    Average,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Layer {
    /// Quantity in thousandths.
    pub quantity: String,
    /// Total cost of this layer in minor units (exact, not unit cost x qty re-rounded).
    pub value: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CostingInput {
    pub method: CostingMethod,
    /// Opening layers (FIFO: oldest first; average: one layer).
    #[serde(default)]
    pub opening: Vec<Layer>,
    pub movements: Vec<Movement>,
    /// Refuse issues that exceed stock on hand (default true).
    #[serde(default)]
    pub allow_negative: Option<bool>,
    /// Rounding for receipt values and partial-layer issue costs (default: half up).
    #[serde(default)]
    pub rounding: Rounding,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MovementCost {
    pub id: String,
    pub quantity: String,
    /// Cost of the movement in minor units (positive for receipts and issues).
    pub value: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CostingResult {
    pub movements: Vec<MovementCost>,
    pub layers: Vec<Layer>,
    pub quantity_on_hand: String,
    pub inventory_value: String,
}

struct L {
    qty: i128,
    value: i128,
}

/// Cost a sequence of stock movements.
pub fn cost_movements(input: &CostingInput) -> Result<CostingResult, KernelError> {
    let mut layers: Vec<L> = Vec::new();
    for l in &input.opening {
        let qty = parse_int("opening.quantity", &l.quantity)?;
        let value = parse_int("opening.value", &l.value)?;
        if qty < 0 || value < 0 {
            return Err(KernelError::invalid("opening layers must not be negative"));
        }
        layers.push(L { qty, value });
    }
    if input.method == CostingMethod::Average && layers.len() > 1 {
        let qty = layers.iter().map(|l| l.qty).sum();
        let value = layers.iter().map(|l| l.value).sum();
        layers = vec![L { qty, value }];
    }

    let mut out = Vec::with_capacity(input.movements.len());
    for m in &input.movements {
        match m {
            Movement::Receipt { id, quantity, unit_cost } => {
                let qty = parse_int("quantity", quantity)?;
                let cost = parse_int("unitCost", unit_cost)?;
                if qty <= 0 || cost < 0 {
                    return Err(KernelError::invalid(&format!("receipt {id}: quantity must be positive and cost non-negative")));
                }
                let value = input.rounding.div(mul(qty, cost)?, QTY_SCALE)?;
                match input.method {
                    CostingMethod::Fifo => layers.push(L { qty, value }),
                    CostingMethod::Average => {
                        if let Some(l) = layers.first_mut() {
                            l.qty = add(l.qty, qty)?;
                            l.value = add(l.value, value)?;
                        } else {
                            layers.push(L { qty, value });
                        }
                    }
                }
                out.push(MovementCost { id: id.clone(), quantity: qty.to_string(), value: value.to_string() });
            }
            Movement::Issue { id, quantity } => {
                let qty = parse_int("quantity", quantity)?;
                if qty <= 0 {
                    return Err(KernelError::invalid(&format!("issue {id}: quantity must be positive")));
                }
                let on_hand: i128 = layers.iter().map(|l| l.qty).sum();
                if qty > on_hand && !input.allow_negative.unwrap_or(false) {
                    return Err(KernelError::insufficient(&format!("issue {id}: {qty} requested, {on_hand} on hand")));
                }
                if qty > on_hand {
                    return Err(KernelError::invalid("negative stock costing is not supported"));
                }
                let value = take(&mut layers, qty, &input.rounding)?;
                out.push(MovementCost { id: id.clone(), quantity: qty.to_string(), value: value.to_string() });
            }
        }
    }
    let quantity_on_hand: i128 = layers.iter().map(|l| l.qty).sum();
    let inventory_value: i128 = layers.iter().map(|l| l.value).sum();
    Ok(CostingResult {
        movements: out,
        layers: layers.iter().map(|l| Layer { quantity: l.qty.to_string(), value: l.value.to_string() }).collect(),
        quantity_on_hand: quantity_on_hand.to_string(),
        inventory_value: inventory_value.to_string(),
    })
}

/// Consume `qty` from the front layers. A partially consumed layer gives up value in proportion,
/// rounded; consuming a whole layer takes its exact remaining value, so no rounding residue is left.
fn take(layers: &mut Vec<L>, mut qty: i128, rounding: &Rounding) -> Result<i128, KernelError> {
    let mut cost = 0i128;
    while qty > 0 {
        let Some(front) = layers.first_mut() else {
            return Err(KernelError::insufficient("ran out of stock layers"));
        };
        if qty >= front.qty {
            cost = add(cost, front.value)?;
            qty -= front.qty;
            layers.remove(0);
        } else {
            let part = rounding.div(mul(front.value, qty)?, front.qty)?;
            front.value -= part;
            front.qty -= qty;
            cost = add(cost, part)?;
            qty = 0;
        }
    }
    Ok(cost)
}
