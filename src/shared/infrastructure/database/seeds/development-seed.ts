import type { DataSource } from 'typeorm';
import { Customer } from '../../../../modules/customers/domain/customer';
import { customerMapper } from '../../../../modules/customers/infrastructure/persistence/mappers/customer.mapper';
import { User } from '../../../../modules/identity/domain/user';
import { UserRole } from '../../../../modules/identity/domain/user-role';
import { userMapper } from '../../../../modules/identity/infrastructure/persistence/mappers/user.mapper';
import { Loan } from '../../../../modules/loans/domain/loan';
import { LoanStatus } from '../../../../modules/loans/domain/loan-status';
import { loanMapper } from '../../../../modules/loans/infrastructure/persistence/mappers/loan.mapper';
import { Money } from '../../../domain/value-objects/money';
import { RepaymentPeriod } from '../../../domain/value-objects/repayment-period';
import { RepaymentTerms } from '../../../domain/value-objects/repayment-terms';

export const developmentIds = {
  customerA: '10000000-0000-4000-8000-000000000001',
  customerB: '10000000-0000-4000-8000-000000000002',
  userA: '20000000-0000-4000-8000-000000000001',
  userB: '20000000-0000-4000-8000-000000000002',
  reviewerA: '20000000-0000-4000-8000-000000000003',
  reviewerB: '20000000-0000-4000-8000-000000000004',
  activeLoanA: '30000000-0000-4000-8000-000000000001',
  settledLoanA: '30000000-0000-4000-8000-000000000002',
  activeLoanB: '30000000-0000-4000-8000-000000000003',
  extraActiveLoanA: '30000000-0000-4000-8000-000000000004',
} as const;

export async function seedDevelopment(source: DataSource): Promise<void> {
  const ids = developmentIds;
  const at = new Date('2026-01-01T10:00:00.123Z');
  const repaymentTerms = RepaymentTerms.create(
    RepaymentPeriod.inMonths(24),
    'Monthly installments',
  );

  await source.transaction('SERIALIZABLE', async (manager) => {
    for (const [id, fullName] of [
      [ids.customerA, 'Customer A'],
      [ids.customerB, 'Customer B'],
    ] as const) {
      const row = customerMapper.toRow(
        Customer.create({ id, fullName, createdAt: at }),
      );
      await manager.sql`
        INSERT INTO dbo.customers (id, full_name, created_at)
        SELECT ${row.id}, ${row.fullName}, CONVERT(datetime2(3), ${row.createdAt.toISOString()}, 127)
        WHERE NOT EXISTS (SELECT 1 FROM dbo.customers WITH (UPDLOCK, HOLDLOCK) WHERE id = ${row.id})
      `;
    }
    for (const [id, displayName, customerId, role] of [
      [ids.userA, 'Customer A', ids.customerA, UserRole.CUSTOMER],
      [ids.userB, 'Customer B', ids.customerB, UserRole.CUSTOMER],
      [ids.reviewerA, 'Reviewer A', null, UserRole.REVIEWER],
      [ids.reviewerB, 'Reviewer B', null, UserRole.REVIEWER],
    ] as const) {
      const row = userMapper.toRow(
        User.create({
          id,
          displayName,
          customerId,
          role,
          isActive: true,
          createdAt: at,
        }),
      );
      await manager.sql`
        INSERT INTO dbo.users (id, customer_id, display_name, [role], is_active, created_at)
        SELECT ${row.id}, ${row.customerId}, ${row.displayName}, ${row.role}, 1, CONVERT(datetime2(3), ${row.createdAt.toISOString()}, 127)
        WHERE NOT EXISTS (SELECT 1 FROM dbo.users WITH (UPDLOCK, HOLDLOCK) WHERE id = ${row.id})
      `;
    }
    for (const [id, customerId, loanNumber, status, outstandingDebt] of [
      [
        ids.activeLoanA,
        ids.customerA,
        'DEV-LOAN-01',
        LoanStatus.ACTIVE,
        600_000_000n,
      ],
      [ids.settledLoanA, ids.customerA, 'DEV-LOAN-02', LoanStatus.SETTLED, 0n],
      [
        ids.activeLoanB,
        ids.customerB,
        'DEV-LOAN-03',
        LoanStatus.ACTIVE,
        100_000_000n,
      ],
      [
        ids.extraActiveLoanA,
        ids.customerA,
        'DEV-LOAN-04',
        LoanStatus.ACTIVE,
        50_000_000n,
      ],
    ] as const) {
      const row = loanMapper.toRow(
        Loan.reconstitute({
          id,
          customerId,
          loanNumber,
          status,
          outstandingDebt: Money.fromRials(outstandingDebt),
          principalAmount: Money.fromRials(1_000_000_000n),
          repaymentTerms,
          version: 1,
          createdAt: at,
          updatedAt: at,
        }),
      );
      await manager.sql`
        INSERT INTO dbo.loans (id, customer_id, loan_number, principal_amount, outstanding_debt,
          repayment_period_months, repayment_conditions, status, version, created_at, updated_at)
        SELECT ${row.id}, ${row.customerId}, ${row.loanNumber}, CONVERT(decimal(19,0), ${row.principalAmount}),
          CONVERT(decimal(19,0), ${row.outstandingDebt}), ${row.periodMonths}, ${row.conditions}, ${row.status},
          ${row.version}, CONVERT(datetime2(3), ${row.createdAt.toISOString()}, 127),
          CONVERT(datetime2(3), ${row.updatedAt.toISOString()}, 127)
        WHERE NOT EXISTS (SELECT 1 FROM dbo.loans WITH (UPDLOCK, HOLDLOCK) WHERE id = ${row.id})
      `;
    }
  });
}
