import { DomainError } from './errors';

/** ISO 4217 currency code with its minor-unit exponent. */
export const CURRENCY_EXPONENT: Readonly<Record<string, number>> = {
  KES: 2,
  USD: 2,
  EUR: 2,
  GBP: 2,
  UGX: 0,
  TZS: 2,
  RWF: 0,
};

const KNOWN: ReadonlySet<string> = new Set(Intl.supportedValuesOf('currency'));

/** True for an ISO 4217 code the runtime knows (KES, USD, UGX, ...). */
export function isCurrencyCode(code: string): boolean {
  return /^[A-Z]{3}$/.test(code) && (CURRENCY_EXPONENT[code] !== undefined || KNOWN.has(code));
}

/** Digits after the point in the currency's minor unit: KES 2, UGX 0, KWD 3. */
export function currencyExponent(currency: string): number {
  const e = CURRENCY_EXPONENT[currency];
  if (e !== undefined) return e;
  if (!isCurrencyCode(currency)) throw new DomainError('VALIDATION_FAILED', `Unsupported currency ${currency}`, { currency });
  return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
}

/** Every currency code the platform accepts, sorted. */
export function currencyCodes(): string[] {
  return [...new Set([...KNOWN, ...Object.keys(CURRENCY_EXPONENT)])].sort();
}

/**
 * An exact amount of money in integer minor units (cents). Never a float.
 * Immutable; arithmetic requires matching currencies.
 */
export class Money {
  private constructor(
    readonly minor: bigint,
    readonly currency: string,
  ) {}

  static of(minor: bigint | number, currency: string): Money {
    currencyExponent(currency);
    if (typeof minor === 'number' && !Number.isSafeInteger(minor)) {
      throw new DomainError('VALIDATION_FAILED', 'Money minor units must be a safe integer', { minor });
    }
    return new Money(BigInt(minor), currency);
  }

  static zero(currency: string): Money {
    return Money.of(0n, currency);
  }

  /** Parse a decimal string such as "1200.50" exactly. Rejects more decimals than the currency allows. */
  static parse(decimal: string, currency: string): Money {
    const exp = currencyExponent(currency);
    const m = /^(-)?(\d+)(?:\.(\d+))?$/.exec(decimal.trim());
    if (!m) throw new DomainError('VALIDATION_FAILED', `Invalid amount "${decimal}"`);
    const [, sign, whole = '0', frac = ''] = m;
    if (frac.length > exp) throw new DomainError('VALIDATION_FAILED', `Too many decimals for ${currency}`, { decimal });
    const minor = BigInt(whole + frac.padEnd(exp, '0'));
    return new Money(sign ? -minor : minor, currency);
  }

  private same(other: Money): void {
    if (other.currency !== this.currency) {
      throw new DomainError('VALIDATION_FAILED', `Currency mismatch ${this.currency} vs ${other.currency}`);
    }
  }

  add(other: Money): Money {
    this.same(other);
    return new Money(this.minor + other.minor, this.currency);
  }

  subtract(other: Money): Money {
    this.same(other);
    return new Money(this.minor - other.minor, this.currency);
  }

  negate(): Money {
    return new Money(-this.minor, this.currency);
  }

  isZero(): boolean {
    return this.minor === 0n;
  }

  isNegative(): boolean {
    return this.minor < 0n;
  }

  equals(other: Money): boolean {
    return this.currency === other.currency && this.minor === other.minor;
  }

  compare(other: Money): -1 | 0 | 1 {
    this.same(other);
    return this.minor < other.minor ? -1 : this.minor > other.minor ? 1 : 0;
  }

  /** Decimal string, e.g. "1200.50". */
  toDecimal(): string {
    const exp = currencyExponent(this.currency);
    const neg = this.minor < 0n;
    const abs = (neg ? -this.minor : this.minor).toString().padStart(exp + 1, '0');
    const whole = exp === 0 ? abs : abs.slice(0, abs.length - exp);
    const frac = exp === 0 ? '' : `.${abs.slice(abs.length - exp)}`;
    return `${neg ? '-' : ''}${whole}${frac}`;
  }

  /** Human format, e.g. "KSh 1,200.50". */
  format(locale = 'en-KE'): string {
    const exp = currencyExponent(this.currency);
    const [w = '0', f] = this.toDecimal().replace('-', '').split('.');
    const grouped = BigInt(w).toLocaleString(locale);
    const sym = this.currency === 'KES' ? 'KSh' : this.currency;
    return `${this.minor < 0n ? '-' : ''}${sym} ${grouped}${exp > 0 && f !== undefined ? `.${f}` : ''}`;
  }

  toJSON(): { minor: string; currency: string } {
    return { minor: this.minor.toString(), currency: this.currency };
  }
}

/** Sum a list of Money values in one currency. */
export function sumMoney(values: readonly Money[], currency: string): Money {
  return values.reduce((acc, v) => acc.add(v), Money.zero(currency));
}

/** A decimal string as an integer and its scale: "-12.50" -> [-1250n, 2]. */
function parseDecimal(v: string): [bigint, number] {
  const m = /^(-)?(\d+)(?:\.(\d+))?$/.exec(v.trim());
  if (!m) throw new DomainError('VALIDATION_FAILED', `Invalid number "${v}"`);
  const [, sign, whole = '0', frac = ''] = m;
  const n = BigInt(whole + frac);
  return [sign ? -n : n, frac.length];
}

/**
 * a × b exactly, rounded half away from zero to `scale` digits after the point, as text:
 * multiplyRound("10.03", "129.5", 2) = "1298.89".
 */
export function multiplyRound(a: string, b: string, scale: number): string {
  const [x, sx] = parseDecimal(a);
  const [y, sy] = parseDecimal(b);
  let n = x * y;
  const s = sx + sy;
  if (s > scale) {
    const d = 10n ** BigInt(s - scale);
    const q = n / d;
    const r = n % d;
    const neg = n < 0n;
    const twice = (neg ? -r : r) * 2n;
    n = twice >= d ? q + (neg ? -1n : 1n) : q;
  } else n *= 10n ** BigInt(scale - s);
  const neg = n < 0n;
  const digits = (neg ? -n : n).toString().padStart(scale + 1, '0');
  const out = scale > 0 ? `${digits.slice(0, -scale)}.${digits.slice(-scale)}` : digits;
  return neg && /[1-9]/.test(out) ? `-${out}` : out;
}
