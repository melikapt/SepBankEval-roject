import { Module } from '@nestjs/common';
import { IdentityHttpModule } from '../../identity/presentation/identity-http.module';
import { LoansApplicationModule } from '../loans-application.module';
import { LoansController } from './loans.controller';

@Module({
  imports: [IdentityHttpModule, LoansApplicationModule],
  controllers: [LoansController],
})
export class LoansHttpModule {}
