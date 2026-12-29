import { Module, type DynamicModule } from '@nestjs/common';
import type { AppConfig } from '../config';
import { MemoryRateLimits, PostgresRateLimits } from '@ew/platform/tenancy';
import { systemClock } from '@ew/shared/utils';
import type { Platform } from '@ew/runtime/server';
import { AccountController } from './account';
import { InterfaceFrameController } from './interfaces';
import { RegistryController } from './registry';
import { AnnouncementsController, AuthController, HealthController, HookController, WorkspaceController } from './controllers';
import { CommandLimits, RateLimiter } from './rate-limit';
import { AUTH_LIMITER, COMMAND_LIMITS, CONFIG, ERROR_LOG, PLATFORM } from './tokens';

/** The Nest shell: routes and wiring only. All behaviour lives in the platform libraries. */
@Module({})
export class AppModule {
  static with(platform: Platform, config: AppConfig, log: (e: unknown) => void): DynamicModule {
    // One store for every limit; Postgres shares counts across API instances (ADR 0028).
    const store =
      config.RATE_LIMIT_STORE === 'memory' ? new MemoryRateLimits(systemClock) : new PostgresRateLimits(platform.db, systemClock);
    return {
      module: AppModule,
      controllers: [
        AuthController,
        AnnouncementsController,
        AccountController,
        RegistryController,
        InterfaceFrameController,
        WorkspaceController,
        HookController,
        HealthController,
      ],
      providers: [
        { provide: PLATFORM, useValue: platform },
        { provide: CONFIG, useValue: config },
        { provide: ERROR_LOG, useValue: log },
        { provide: AUTH_LIMITER, useValue: new RateLimiter(store, config.AUTH_RATE_LIMIT) },
        {
          provide: COMMAND_LIMITS,
          useValue: new CommandLimits(store, platform.registry, {
            reads: config.COMMAND_READ_RATE_LIMIT ?? 600,
            writes: config.COMMAND_WRITE_RATE_LIMIT ?? 120,
            workspace: config.WORKSPACE_RATE_LIMIT ?? 3000,
          }),
        },
      ],
    };
  }
}
