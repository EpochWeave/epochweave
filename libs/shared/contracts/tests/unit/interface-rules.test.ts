import { describe, expect, it } from 'vitest';
import { factOf, orderTotals, rulePasses, stopsLine, type InterfaceRule, type OrderLine } from '../../src';

const line = (name: string, price: number, quantity: number, facts: Record<string, string> = {}): OrderLine => ({
  id: name,
  name,
  price,
  quantity,
  facts,
});
const rule = (r: Omit<InterfaceRule, 'id'>): InterfaceRule => ({ id: 'r', ...r });

describe('orderTotals', () => {
  it('takes a discount off the item it is about, and charges the order', () => {
    const rules = [
      rule({ on: 'total', if: { field: '~quantity', op: 'min', value: '6' }, do: 'off', with: '10' }),
      rule({ on: 'total', if: { field: '~customer', op: 'is', value: 'Take away' }, do: 'add', with: '50' }),
    ];
    const lines = [line('Croissant', 220, 6), line('Sourdough', 480, 1)];
    expect(orderTotals(lines, rules, { '~customer': 'Take away' })).toEqual({
      items: 1800,
      extras: [
        { label: '10% off Croissant', amount: -132 },
        { label: 'Charge, Take away', amount: 50 },
      ],
      total: 1718,
    });
    expect(orderTotals(lines, rules, { '~customer': 'Eat in' }).total).toBe(1668);
  });

  it('works in whole cents, so nothing is lost to rounding', () => {
    expect(orderTotals([line('Tape', 0.1, 3)], [], {}).total).toBe(0.3);
    expect(orderTotals([line('Bolt', 33.33, 3)], [rule({ on: 'total', do: 'off', with: '5' })], {})).toMatchObject({
      items: 99.99,
      total: 94.99,
    });
  });

  it('charges nothing for an empty order and never goes below zero', () => {
    expect(orderTotals([], [rule({ on: 'total', do: 'add', with: '50' })], {}).total).toBe(0);
    const twice = [rule({ on: 'total', do: 'off', with: '80' }), rule({ on: 'total', do: 'off', with: '80' })];
    expect(orderTotals([line('Tea', 100, 1)], twice, {}).total).toBe(0);
  });

  it('looks at the order before discounts for a rule about its size', () => {
    const rules = [
      rule({ on: 'total', do: 'off', with: '50' }),
      rule({ on: 'total', if: { field: '~total', op: 'min', value: '1000' }, do: 'add', with: '200' }),
    ];
    expect(orderTotals([line('Cement', 1000, 1)], rules, {}).total).toBe(700);
  });
});

describe('rules', () => {
  it('stop an item when the last one asked for is not there', () => {
    const rules = [rule({ on: 'added', if: { field: 'left', op: 'less', value: '1' }, do: 'stop', with: 'None left' })];
    expect(stopsLine(rules, { left: '3' }, 3, 'left')).toBeUndefined();
    expect(stopsLine(rules, { left: '3' }, 4, 'left')).toBe('None left');
  });

  it('do not take an empty number for a small one', () => {
    expect(rulePasses({ if: { field: 'rent', op: 'less', value: '60000' } }, { rent: '' })).toBe(false);
    expect(rulePasses({ if: { field: 'rent', op: 'min', value: '0' } }, {})).toBe(false);
  });

  it('read money by its amount and a choice by its id', () => {
    expect([factOf({ amount: '12.50', currency: 'KES' }), factOf('vacant'), factOf(3), factOf(true), factOf(null), factOf(['x'])]).toEqual([
      '12.50',
      'vacant',
      '3',
      'true',
      '',
      '',
    ]);
  });
});
