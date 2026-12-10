import { DomainError } from '../../../src/shared/domain/errors/domain-error';
import { Money } from '../../../src/shared/domain/value-objects/money';
import { RepaymentPeriod } from '../../../src/shared/domain/value-objects/repayment-period';
import { RepaymentTerms } from '../../../src/shared/domain/value-objects/repayment-terms';

describe('Money', () => {
  it.each(['0', '1', '9007199254740993', '9999999999999999999'])(
    'preserves %s Rials exactly',
    (decimal) => {
      const money = Money.fromDecimalString(decimal);
      expect(money.rials).toBe(BigInt(decimal));
      expect(money.currency).toBe('IRR');
      expect(money.equals(Money.fromRials(BigInt(decimal)))).toBe(true);
      expect(money.isPositive()).toBe(decimal !== '0');
      expect(JSON.stringify({ money })).toBe(`{"money":"${decimal}"}`);
    },
  );

  it.each([-1n, 10_000_000_000_000_000_000n, 5 as unknown as bigint])(
    'rejects invalid raw amount %s',
    (value) => {
      expect(() => Money.fromRials(value)).toThrow(DomainError);
    },
  );

  it.each([
    '',
    '-1',
    '+1',
    ' 1',
    '1\n',
    '1.0',
    '1e3',
    '۱۲',
    '10000000000000000000',
  ])('rejects invalid decimal input %p', (value) => {
    expect(() => Money.fromDecimalString(value)).toThrow(DomainError);
  });

  it('compares adjacent large amounts without rounding and cannot be overwritten', () => {
    const value = Money.fromDecimalString('9007199254740993');
    expect(value.equals(Money.fromDecimalString('9007199254740992'))).toBe(
      false,
    );
    expect(Reflect.set(value, 'rials', 0n)).toBe(false);
    expect(value.rials).toBe(9007199254740993n);
  });
});

describe('RepaymentPeriod and RepaymentTerms', () => {
  it.each([1, 2_147_483_647])('accepts SQL INT boundary %i', (months) => {
    expect(RepaymentPeriod.inMonths(months).months).toBe(months);
  });

  it.each([
    0,
    -1,
    1.5,
    2_147_483_648,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    '12' as unknown as number,
  ])('rejects invalid period %s', (value) => {
    expect(() => RepaymentPeriod.inMonths(value)).toThrow(
      expect.objectContaining({ code: 'INVALID_REPAYMENT_TERMS' }),
    );
  });

  it.each(['', ' \t\n ', 'x'.repeat(2001)])(
    'rejects invalid conditions with length %p',
    (value) => {
      expect(() =>
        RepaymentTerms.create(RepaymentPeriod.inMonths(12), value),
      ).toThrow(expect.objectContaining({ code: 'INVALID_REPAYMENT_TERMS' }));
    },
  );

  it('normalizes text, supports the maximum condition length, and compares by value', () => {
    const period = RepaymentPeriod.inMonths(12);
    const text = 'x'.repeat(2000);
    const value = RepaymentTerms.create(period, ` ${text} `);
    expect(value.conditions).toBe(text);
    expect(
      value.equals(RepaymentTerms.create(RepaymentPeriod.inMonths(12), text)),
    ).toBe(true);
    expect(
      value.equals(RepaymentTerms.create(RepaymentPeriod.inMonths(13), text)),
    ).toBe(false);
    expect(value.equals(RepaymentTerms.create(period, 'Other'))).toBe(false);
    expect(Reflect.set(period, 'months', 0)).toBe(false);
    expect(Reflect.set(value, 'conditions', '')).toBe(false);
  });

  it('rejects a fabricated period in complete terms', () => {
    expect(() =>
      RepaymentTerms.create({ months: 0 } as RepaymentPeriod, 'Monthly'),
    ).toThrow(expect.objectContaining({ code: 'INVALID_REPAYMENT_TERMS' }));
  });
});
