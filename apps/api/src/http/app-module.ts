import { Module, type DynamicModule } from '@nestjs/common';
import type { ApiConfig } from '../config';
import type { Platform } from '@ew/runtime/server';
import { AccountController } from './account';
import { AuthController, HealthController, HookController, WorkspaceController } from './controllers';
import { RateLimiter } from './rate-limit';
import { AUTH_LIMITER, CONFIG, PLATFORM } from './tokens';

/** The Nest shell: routes and wiring only. All behaviour lives in the platform libraries. */
@Module({})
export class AppModule {
  static with(platform: Platform, config: Pick<ApiConfig, 'AUTH_RATE_LIMIT' | 'WEB_URL'>): DynamicModule {
    return {
      module: AppModule,
      controllers: [AuthController, AccountController, WorkspaceController, HookController, HealthController],
      providers: [
        { provide: PLATFORM, useValue: platform },
        { provide: CONFIG, useValue: config },
        { provide: AUTH_LIMITER, useValue: new RateLimiter(config.AUTH_RATE_LIMIT) },
      ],
    };
  }
}
