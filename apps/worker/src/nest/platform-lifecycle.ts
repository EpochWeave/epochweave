import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import type { Platform } from '@ew/runtime/server';
import { PLATFORM } from './tokens';

/** Closes the database pools last, after every job has stopped (Nest runs this hook after theirs). */
@Injectable()
export class PlatformLifecycle implements OnApplicationShutdown {
  constructor(@Inject(PLATFORM) private readonly platform: Platform) {}

  onApplicationShutdown(): Promise<void> {
    return this.platform.close();
  }
}
