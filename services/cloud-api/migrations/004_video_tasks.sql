-- P5：视频任务落库与分辨率分档价。任务表只存状态、金额与上游任务号，不存提示词和成片。
-- price_tiers 的键是分辨率（如 480P），值是微元每秒，由管理员在后台录入，和 Tokence 公开价对齐。
ALTER TABLE models ADD COLUMN price_tiers JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE TABLE video_tasks (
  id               TEXT PRIMARY KEY,
  account_id       TEXT NOT NULL REFERENCES accounts(id),
  device_id        TEXT,
  usage_id         TEXT NOT NULL,
  model_id         TEXT NOT NULL,
  upstream_task_id TEXT,
  status           TEXT NOT NULL CHECK (status IN ('submitting', 'running', 'succeeded', 'failed')),
  upstream_status  TEXT NOT NULL DEFAULT '',
  resolution       TEXT NOT NULL,
  duration_s       INTEGER NOT NULL,
  ratio            TEXT NOT NULL,
  idempotency_key  TEXT NOT NULL,
  hold_amount      BIGINT NOT NULL DEFAULT 0,
  charged_amount   BIGINT NOT NULL DEFAULT 0,
  error_code       TEXT,
  error_message    TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at      TIMESTAMPTZ,
  UNIQUE (account_id, idempotency_key)
);

CREATE INDEX video_tasks_account ON video_tasks (account_id, created_at DESC);

CREATE INDEX video_tasks_status ON video_tasks (status);
