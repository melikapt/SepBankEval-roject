import { PersistenceError } from '../../../../../shared/application/ports/persistence-error';
import type { TransactionScope } from '../../../../../shared/infrastructure/database/transaction-scope';
import type {
  RequestListItem,
  RequestListSelection,
  RequestSortField,
} from '../../../application/models/request-list';
import type { RequestListReader } from '../../../application/ports/request-list-reader';
import { ReschedulingRequestRow } from '../entities/rescheduling-requests.row';

const sortColumns: Record<RequestSortField, string> = {
  createdAt: 'request.created_at',
  updatedAt: 'request.updated_at',
  status: 'request.status',
  outstandingDebt: 'request.outstanding_debt',
};

type ListRow = Omit<RequestListItem, 'createdAt' | 'updatedAt'> & {
  createdAt: Date;
  updatedAt: Date;
};

export class SqlServerRequestListReader implements RequestListReader {
  constructor(private readonly scope: TransactionScope) {}

  list(selection: RequestListSelection) {
    return this.scope.execute(async () => {
      if (
        !Object.hasOwn(sortColumns, selection.sortBy) ||
        (selection.sortOrder !== 'ASC' && selection.sortOrder !== 'DESC')
      ) {
        throw new PersistenceError(
          'PERSISTENCE_MISUSE',
          'Unsupported request sort.',
        );
      }

      const query = this.scope.manager.createQueryBuilder(
        ReschedulingRequestRow,
        'request',
      );
      if (selection.status !== undefined)
        query.andWhere('request.status = :status', {
          status: selection.status,
        });
      if (selection.customerId !== undefined)
        query.andWhere('request.customer_id = :customerId', {
          customerId: selection.customerId,
        });
      if (selection.loanId !== undefined)
        query.andWhere('request.loan_id = :loanId', {
          loanId: selection.loanId,
        });
      if (selection.reviewerId !== undefined)
        query.andWhere('request.reviewer_id = :reviewerId', {
          reviewerId: selection.reviewerId,
        });
      if (selection.createdFrom !== undefined) {
        query.andWhere(
          'request.created_at >= CONVERT(datetime2(3), :createdFrom, 127)',
          { createdFrom: selection.createdFrom.toISOString() },
        );
      }
      if (selection.createdTo !== undefined) {
        query.andWhere(
          'request.created_at <= CONVERT(datetime2(3), :createdTo, 127)',
          { createdTo: selection.createdTo.toISOString() },
        );
      }

      const total = await query.clone().getCount();
      const rows = await query
        .select('request.id', 'id')
        .addSelect('request.loan_id', 'loanId')
        .addSelect('request.customer_id', 'customerId')
        .addSelect('request.reviewer_id', 'reviewerId')
        .addSelect('request.status', 'status')
        .addSelect(
          'CONVERT(varchar(19), request.outstanding_debt)',
          'outstandingDebt',
        )
        .addSelect('request.created_at', 'createdAt')
        .addSelect('request.updated_at', 'updatedAt')
        .orderBy(sortColumns[selection.sortBy], selection.sortOrder)
        .addOrderBy('request.id', selection.sortOrder)
        .offset(selection.offset)
        .limit(selection.limit)
        .getRawMany<ListRow>();

      return {
        data: rows.map((row): RequestListItem => ({
          ...row,
          id: row.id.toLowerCase(),
          loanId: row.loanId.toLowerCase(),
          customerId: row.customerId.toLowerCase(),
          reviewerId: row.reviewerId?.toLowerCase() ?? null,
          createdAt: row.createdAt.toISOString(),
          updatedAt: row.updatedAt.toISOString(),
        })),
        total,
      };
    });
  }
}
