import 'reflect-metadata';
import pino from 'pino';
import { REDACTED_LOG_PATHS } from '@ew/runtime/http';
import { createPlatform, platformParams } from '@ew/runtime/server';
import { loadConfig } from './config';
import { createWorker } from './nest/create-worker';

const config = loadConfig();
const log = pino({ level: config.LOG_LEVEL, redact: REDACTED_LOG_PATHS });
const platform = await createPlatform(platformParams(config));

const app = await createWorker({ platform, config, log });
// On SIGTERM or SIGINT, jobs finish the run in progress, then the pools close.
app.enableShutdownHooks(['SIGTERM', 'SIGINT']);
log.info('worker started');
