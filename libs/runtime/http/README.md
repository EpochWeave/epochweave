# @ew/runtime/http

HTTP hardening that the customer API and the operator console's API share: session cookies,
address allowlists, security headers, origin checks, request ids, log redaction and one shape for errors.
Fastify and NestJS's error filter only; no platform services.
