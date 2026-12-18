-- Fixed-window counters for rate limits, shared by every API instance.
CREATE TABLE "rate_limits" (
    "name" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "window" BIGINT NOT NULL,
    "count" INTEGER NOT NULL,

    CONSTRAINT "rate_limits_pkey" PRIMARY KEY ("name","subject")
);

CREATE INDEX "rate_limits_name_window_idx" ON "rate_limits"("name", "window");
