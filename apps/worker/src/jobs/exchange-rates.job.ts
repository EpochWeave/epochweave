import { Inject, Injectable } from '@nestjs/common';
import type { Logger } from 'pino';
import type { Platform } from '@ew/runtime/server';
import type { WorkerConfig } from '../config';
import { WorkerHealth } from '../health';
import { PeriodicJob } from '../nest/periodic-job';
import { CONFIG, LOG, PLATFORM } from '../nest/tokens';

/** A fetch that brought yesterday's rates (none published yet today) is not repeated for this long. */
const REFETCH_AFTER_MS = 12 * 3_600_000;

/**
 * Exchange rates: once a day, checked hourly and at start-up (ADR 0026). Providers publish on
 * business days; a failure retries at the next check.
 */
@Injectable()
export class ExchangeRatesJob extends PeriodicJob {
  private lastFetch = 0;

  constructor(
    @Inject(PLATFORM) private readonly platform: Platform,
    @Inject(CONFIG) private readonly config: WorkerConfig,
    @Inject(WorkerHealth) health: WorkerHealth,
    @Inject(LOG) log: Logger,
  ) {
    super({ name: 'fx', everyMs: config.FX_CHECK_EVERY_MS, failure: 'exchange rate fetch failed' }, health, log);
  }

  protected async run(): Promise<void> {
    if (this.config.FX_FETCH === 'off') return;
    const today = new Date().toISOString().slice(0, 10);
    const newest = await this.platform.rates.newestFetchedDay();
    if (newest !== null && (newest >= today || Date.now() - this.lastFetch < REFETCH_AFTER_MS)) return;
    const r = await this.platform.refreshRates();
    if (r.failed.length > 0) {
      this.log.warn(r, 'some exchange rates could not be fetched; will retry');
      return;
    }
    this.lastFetch = Date.now();
    this.log.info(r, 'exchange rates fetched');
  }
}
