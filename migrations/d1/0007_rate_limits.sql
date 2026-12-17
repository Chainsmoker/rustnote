-- Fixed-window abuse counters. `bucket` is a SHA-256 of "<scope>|<subject>" so
-- client addresses and emails are never stored in clear text. Rows older than a
-- day are pruned opportunistically by the Worker.

CREATE TABLE rate_limit_counters (
    bucket TEXT NOT NULL,
    window_start INTEGER NOT NULL,
    hits INTEGER NOT NULL CHECK (hits >= 0),
    PRIMARY KEY (bucket, window_start)
) WITHOUT ROWID;

CREATE INDEX idx_rate_limit_counters_window ON rate_limit_counters (window_start);
