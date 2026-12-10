import { Customer } from '../../../src/modules/customers/domain/customer';
import { UserRole } from '../../../src/modules/identity/domain/user-role';
import { User } from '../../../src/modules/identity/domain/user';
import { LoanStatus } from '../../../src/modules/loans/domain/loan-status';
import { Loan } from '../../../src/modules/loans/domain/loan';
import { DomainError } from '../../../src/shared/domain/errors/domain-error';
import { Money } from '../../../src/shared/domain/value-objects/money';
import { RepaymentTerms } from '../../../src/shared/domain/value-objects/repayment-terms';
import {
  customer,
  customerId,
  debt,
  id,
  reviewer,
  terms,
  time,
} from './fixtures';

function newLoan() {
  return {
    id: id(10),
    customerId,
    loanNumber: ' LN-01 ',
    principalAmount: Money.fromRials(10_000_000_000_000_000n),
    outstandingDebt: debt,
    repaymentTerms: terms(),
    createdAt: time(),
  };
}

describe('Customer and User', () => {
  it('validates names and protects entity dates at creation and reconstitution', () => {
    const createdAt = time();
    const entity = Customer.create({
      id: id(10).toUpperCase(),
      fullName: ' Test Customer ',
      createdAt,
    });
    createdAt.setTime(0);
    const snapshot = entity.toSnapshot();
    expect(snapshot).toEqual({
      id: id(10),
      fullName: 'Test Customer',
      createdAt: time(),
    });
    const restored = Customer.reconstitute(snapshot);
    snapshot.createdAt.setTime(0);
    expect(entity.toSnapshot().createdAt).toEqual(time());
    expect(restored.toSnapshot().createdAt).toEqual(time());
    expect(() => Customer.create({ ...snapshot, fullName: ' ' })).toThrow(
      DomainError,
    );
    expect(() => Customer.create({ ...snapshot, id: 'invalid' })).toThrow(
      DomainError,
    );
  });

  it('requires a customer association only for the customer role', () => {
    const input = customer().toSnapshot();
    expect(() => User.create({ ...input, customerId: null })).toThrow(
      DomainError,
    );
    expect(() => User.create({ ...input, role: 'ADMIN' as UserRole })).toThrow(
      DomainError,
    );
    expect(() =>
      User.create({ ...input, isActive: 'false' as unknown as boolean }),
    ).toThrow(DomainError);
    expect(reviewer().customerId).toBeNull();
    expect(User.create({ ...input, role: UserRole.REVIEWER }).customerId).toBe(
      customerId,
    );
  });

  it('restores inactive user details and isolates input and output dates', () => {
    const persisted = customer(2, customerId, false).toSnapshot();
    const restored = User.reconstitute(persisted);
    expect(restored.toSnapshot()).toEqual(persisted);
    persisted.createdAt.setTime(0);
    restored.toSnapshot().createdAt.setTime(1);
    expect(restored.toSnapshot().createdAt).toEqual(time());
    expect(restored.isActive).toBe(false);
    expect(Reflect.set(restored, 'role', UserRole.REVIEWER)).toBe(false);
  });
});

describe('Loan aggregate', () => {
  it('applies terms to an active loan while retaining debt and status', () => {
    const loan = Loan.create(newLoan());
    const before = loan.toSnapshot();
    const newTerms = terms(24, ' Revised terms ');
    const updatedAt = time(2);
    expect(loan.isEligibleForRescheduling()).toBe(true);
    loan.applyRepaymentTerms(newTerms, updatedAt);
    updatedAt.setTime(0);
    expect(loan.toSnapshot()).toEqual({
      ...before,
      version: 2,
      updatedAt: time(2),
      repaymentTerms: newTerms,
    });
    expect(loan.toSnapshot().loanNumber).toBe('LN-01');
    expect(loan.toSnapshot().outstandingDebt.rials).toBe(9007199254740993n);
    expect(loan.toSnapshot().status).toBe(LoanStatus.ACTIVE);
  });

  it.each([LoanStatus.SETTLED, LoanStatus.ACTIVE])(
    'blocks terms when %s and the outstanding debt is zero',
    (status) => {
      const before = {
        ...Loan.create(newLoan()).toSnapshot(),
        status,
        outstandingDebt: Money.fromRials(0n),
      };
      const loan = Loan.reconstitute(before);
      expect(loan.isEligibleForRescheduling()).toBe(false);
      expect(() => loan.applyRepaymentTerms(terms(24), time(2))).toThrow(
        expect.objectContaining({ code: 'INELIGIBLE_LOAN' }),
      );
      expect(loan.toSnapshot()).toEqual(before);
    },
  );

  it('rejects a settled loan even with positive debt', () => {
    const loan = Loan.reconstitute({
      ...Loan.create(newLoan()).toSnapshot(),
      status: LoanStatus.SETTLED,
    });
    expect(() => loan.assertEligibleForRescheduling()).toThrow(DomainError);
  });

  it('validates principal, persisted status, version, timestamps, and terms', () => {
    const state = Loan.create(newLoan()).toSnapshot();
    expect(() =>
      Loan.create({ ...newLoan(), principalAmount: Money.fromRials(0n) }),
    ).toThrow(DomainError);
    expect(() => Loan.reconstitute({ ...state, version: 0 })).toThrow(
      DomainError,
    );
    expect(() =>
      Loan.reconstitute({ ...state, status: 'RESCHEDULED' as LoanStatus }),
    ).toThrow(DomainError);
    expect(() => Loan.reconstitute({ ...state, updatedAt: time(-1) })).toThrow(
      DomainError,
    );
    expect(() =>
      Loan.reconstitute({ ...state, repaymentTerms: {} as RepaymentTerms }),
    ).toThrow(DomainError);
  });

  it('rehydrates exact dates and version and leaves state untouched for failed updates', () => {
    const input = {
      ...Loan.create(newLoan()).toSnapshot(),
      version: 9,
      updatedAt: time(5),
    };
    const loan = Loan.reconstitute(input);
    const before = loan.toSnapshot();
    expect(before).toEqual(input);
    input.createdAt.setTime(0);
    input.updatedAt.setTime(0);
    loan.toSnapshot().updatedAt.setTime(0);
    expect(() => loan.applyRepaymentTerms(terms(), time(4))).toThrow(
      DomainError,
    );
    expect(() =>
      loan.applyRepaymentTerms({} as RepaymentTerms, time(6)),
    ).toThrow(DomainError);
    expect(loan.toSnapshot()).toEqual(before);
  });
});
