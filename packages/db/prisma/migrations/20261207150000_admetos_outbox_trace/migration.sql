-- The trace and span that wrote an outbox row, so its publish continues that trace.
ALTER TABLE "admetos_event_outbox" ADD COLUMN "traceId" TEXT;
ALTER TABLE "admetos_event_outbox" ADD COLUMN "spanId" TEXT;
