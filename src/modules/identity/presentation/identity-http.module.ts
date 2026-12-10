import { Module } from '@nestjs/common';
import { PersistenceModule } from '../../../shared/infrastructure/database/persistence.module';
import { MockIdentityGuard } from './mock-identity.guard';

@Module({
  imports: [PersistenceModule],
  providers: [MockIdentityGuard],
  exports: [MockIdentityGuard, PersistenceModule],
})
export class IdentityHttpModule {}
