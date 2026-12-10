import { Module } from '@nestjs/common';
import {
  UNIT_OF_WORK,
  type UnitOfWork,
} from '../../shared/application/ports/unit-of-work';
import { PersistenceModule } from '../../shared/infrastructure/database/persistence.module';
import { GetCustomerLoansHandler } from './application/queries/get-customer-loans.handler';
import { GetLoanHandler } from './application/queries/get-loan.handler';

const queries = [GetCustomerLoansHandler, GetLoanHandler];

@Module({
  imports: [PersistenceModule],
  providers: queries.map((Handler) => ({
    provide: Handler,
    inject: [UNIT_OF_WORK],
    useFactory: (unitOfWork: UnitOfWork) => new Handler(unitOfWork),
  })),
  exports: queries,
})
export class LoansApplicationModule {}
