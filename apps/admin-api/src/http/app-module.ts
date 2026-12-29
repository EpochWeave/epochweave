import { Module, type DynamicModule } from '@nestjs/common';
import { PostgresRateLimits } from '@ew/platform/tenancy';
import { systemClock } from '@ew/shared/utils';
import type { Platform } from '@ew/runtime/server';
import type { AppConfig } from '../config';
import {
  AccessController,
  AuthController,
  ClientsController,
  HealthController,
  LogController,
  ModulesController,
  PublishersController,
  StaffController,
} from './controllers';
import { ConnectorsController } from './connectors';
import { InterfacesController } from './interfaces';
import { AccountsController, OwnershipController, PlatformController } from './operations';
import { CONFIG, PLATFORM, SIGN_IN_LIMITER } from './tokens';

/** The console's Nest shell: routes and wiring only. Behaviour lives in the platform libraries. */
@Module({})
export class AppModule {
  static with(platform: Platform, config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      controllers: [
        AuthController,
        ClientsController,
        AccessController,
        ModulesController,
        PublishersController,
        StaffController,
        LogController,
        HealthController,
        AccountsController,
        OwnershipController,
        PlatformController,
        ConnectorsController,
        InterfacesController,
      ],
      providers: [
        { provide: PLATFORM, useValue: platform },
        { provide: CONFIG, useValue: config },
        { provide: SIGN_IN_LIMITER, useValue: new PostgresRateLimits(platform.db, systemClock) },
      ],
    };
  }
}
