import {
  Inject,
  Injectable,
  Module,
  type OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { DatabaseEnvironment } from '../../../config/database-environment';
import { UNIT_OF_WORK } from '../../application/ports/unit-of-work';
import { createSqlServerDataSource } from './sql-server-data-source';
import { SqlServerUnitOfWork } from './sql-server-unit-of-work';

@Injectable()
class PersistenceLifecycle implements OnModuleDestroy {
  constructor(
    @Inject(UNIT_OF_WORK) private readonly unitOfWork: SqlServerUnitOfWork,
  ) {}

  async onModuleDestroy(): Promise<void> {
    await this.unitOfWork.close();
  }
}

@Module({
  providers: [
    {
      provide: UNIT_OF_WORK,
      inject: [ConfigService],
      useFactory: (config: ConfigService<DatabaseEnvironment, true>) =>
        new SqlServerUnitOfWork(() =>
          createSqlServerDataSource({
            DB_HOST: config.get('DB_HOST', { infer: true }),
            DB_PORT: config.get('DB_PORT', { infer: true }),
            DB_USERNAME: config.get('DB_USERNAME', { infer: true }),
            DB_PASSWORD: config.get('DB_PASSWORD', { infer: true }),
            DB_DATABASE: config.get('DB_DATABASE', { infer: true }),
            DB_ENCRYPT: config.get('DB_ENCRYPT', { infer: true }),
            DB_TRUST_SERVER_CERTIFICATE: config.get(
              'DB_TRUST_SERVER_CERTIFICATE',
              { infer: true },
            ),
          }),
        ),
    },
    PersistenceLifecycle,
  ],
  exports: [UNIT_OF_WORK],
})
export class PersistenceModule {}
