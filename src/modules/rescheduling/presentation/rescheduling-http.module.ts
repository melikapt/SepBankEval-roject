import { Module } from '@nestjs/common';
import { IdentityHttpModule } from '../../identity/presentation/identity-http.module';
import { ReschedulingApplicationModule } from '../rescheduling-application.module';
import { ReschedulingCommandsController } from './controllers/rescheduling-commands.controller';
import { ReschedulingQueriesController } from './controllers/rescheduling-queries.controller';

@Module({
  imports: [IdentityHttpModule, ReschedulingApplicationModule],
  controllers: [ReschedulingCommandsController, ReschedulingQueriesController],
})
export class ReschedulingHttpModule {}
