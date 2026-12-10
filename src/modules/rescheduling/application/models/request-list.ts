import type { ReschedulingStatus } from '../../domain/enums/rescheduling-status';

export const requestSortFields = [
  'createdAt',
  'updatedAt',
  'status',
  'outstandingDebt',
] as const;
export type RequestSortField = (typeof requestSortFields)[number];
export type RequestSortOrder = 'ASC' | 'DESC';

export interface RequestListFilters {
  readonly status?: ReschedulingStatus;
  readonly customerId?: string;
  readonly loanId?: string;
  readonly reviewerId?: string;
  readonly createdFrom?: Date;
  readonly createdTo?: Date;
}

export interface ListRequestsQuery extends RequestListFilters {
  readonly page?: number;
  readonly limit?: number;
  readonly sortBy?: RequestSortField;
  readonly sortOrder?: RequestSortOrder;
}

export interface RequestListSelection extends RequestListFilters {
  readonly offset: number;
  readonly limit: number;
  readonly sortBy: RequestSortField;
  readonly sortOrder: RequestSortOrder;
}

export interface RequestListItem {
  readonly id: string;
  readonly loanId: string;
  readonly customerId: string;
  readonly reviewerId: string | null;
  readonly status: ReschedulingStatus;
  readonly outstandingDebt: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface RequestListPage {
  readonly data: readonly RequestListItem[];
  readonly meta: {
    readonly page: number;
    readonly limit: number;
    readonly total: number;
    readonly totalPages: number;
    readonly hasNextPage: boolean;
    readonly hasPreviousPage: boolean;
  };
}
