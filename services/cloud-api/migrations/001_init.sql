-- 橙果AI云端 P2 初始结构。金额单位：微元（1 元 = 1,000,000）。时间：timestamptz。

CREATE TABLE accounts (
  id            TEXT PRIMARY KEY,
  username      TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  balance       BIGINT NOT NULL DEFAULT 0,
  gateway_mode  TEXT NOT NULL DEFAULT 'managed' CHECK (gateway_mode IN ('managed', 'customer')),
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  note          TEXT NOT NULL DEFAULT '',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at  TIMESTAMPTZ,
  CONSTRAINT balance_non_negative CHECK (balance >= 0)
);
CREATE UNIQUE INDEX accounts_username_lower ON accounts (lower(username));

-- 设备：账户在某台电脑上的身份。fingerprint 是客户端上报的机器标识的哈希。
CREATE TABLE devices (
  id            TEXT PRIMARY KEY,
  account_id    TEXT NOT NULL REFERENCES accounts(id),
  fingerprint   TEXT NOT NULL,
  name          TEXT NOT NULL DEFAULT '',
  platform      TEXT NOT NULL DEFAULT '',
  app_version   TEXT NOT NULL DEFAULT '',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (account_id, fingerprint)
);

-- 卡密：只存 HMAC 哈希与可读前缀；明文只在生成时返回一次。
CREATE TABLE card_batches (
  id          TEXT PRIMARY KEY,
  card_type   TEXT NOT NULL,
  quantity    INTEGER NOT NULL,
  note        TEXT NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE cards (
  id                 TEXT PRIMARY KEY,
  batch_id           TEXT NOT NULL REFERENCES card_batches(id),
  code_hash          TEXT NOT NULL UNIQUE,
  code_hint          TEXT NOT NULL,
  code_enc           TEXT NOT NULL,
  card_type          TEXT NOT NULL CHECK (card_type IN ('day', 'day3', 'month', 'year')),
  duration_seconds   INTEGER NOT NULL,
  status             TEXT NOT NULL DEFAULT 'unused' CHECK (status IN ('unused', 'active', 'disabled', 'revoked', 'superseded')),
  account_id         TEXT REFERENCES accounts(id),
  device_fingerprint TEXT,
  device_id          TEXT REFERENCES devices(id),
  activated_at       TIMESTAMPTZ,
  expires_at         TIMESTAMPTZ,
  note               TEXT NOT NULL DEFAULT '',
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX cards_account ON cards (account_id);
CREATE INDEX cards_status ON cards (status);

-- 会话：刷新令牌的哈希。一次登录对应一台设备。
CREATE TABLE sessions (
  id                 TEXT PRIMARY KEY,
  account_id         TEXT NOT NULL REFERENCES accounts(id),
  device_id          TEXT NOT NULL REFERENCES devices(id),
  refresh_hash       TEXT NOT NULL UNIQUE,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at         TIMESTAMPTZ NOT NULL,
  revoked_at         TIMESTAMPTZ
);
CREATE INDEX sessions_account ON sessions (account_id);

-- 余额流水：每一笔加减都有记录，余额 = 流水之和。
CREATE TABLE ledger (
  id             TEXT PRIMARY KEY,
  account_id     TEXT NOT NULL REFERENCES accounts(id),
  kind           TEXT NOT NULL CHECK (kind IN ('admin_credit', 'admin_debit', 'hold', 'settle', 'release')),
  amount         BIGINT NOT NULL,
  balance_after  BIGINT NOT NULL,
  usage_id       TEXT,
  reason         TEXT NOT NULL DEFAULT '',
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ledger_account ON ledger (account_id, created_at DESC);

-- 模型与价格。kind=text 按百万 Token；image 按张；video 按秒。成本价可选，仅用于后台毛利。
CREATE TABLE models (
  id                  TEXT PRIMARY KEY,
  display_name        TEXT NOT NULL,
  kind                TEXT NOT NULL CHECK (kind IN ('text', 'image', 'video')),
  upstream_model      TEXT NOT NULL,
  enabled             BOOLEAN NOT NULL DEFAULT true,
  context_window      INTEGER NOT NULL DEFAULT 1000000,
  max_output_tokens   INTEGER NOT NULL DEFAULT 32768,
  price_input_per_m   BIGINT NOT NULL DEFAULT 0,
  price_output_per_m  BIGINT NOT NULL DEFAULT 0,
  price_per_image     BIGINT NOT NULL DEFAULT 0,
  price_per_second    BIGINT NOT NULL DEFAULT 0,
  cost_input_per_m    BIGINT,
  cost_output_per_m   BIGINT,
  cost_per_image      BIGINT,
  cost_per_second     BIGINT,
  sort_order          INTEGER NOT NULL DEFAULT 0,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 每次模型调用一行：预扣、结算、用量与结果。不存提示词或生成内容。
CREATE TABLE usage_events (
  id              TEXT PRIMARY KEY,
  account_id      TEXT NOT NULL REFERENCES accounts(id),
  device_id       TEXT,
  model_id        TEXT NOT NULL,
  kind            TEXT NOT NULL DEFAULT 'text',
  status          TEXT NOT NULL CHECK (status IN ('pending', 'succeeded', 'failed')),
  hold_amount     BIGINT NOT NULL DEFAULT 0,
  charged_amount  BIGINT NOT NULL DEFAULT 0,
  cost_amount     BIGINT,
  input_tokens    INTEGER NOT NULL DEFAULT 0,
  output_tokens   INTEGER NOT NULL DEFAULT 0,
  cached_tokens   INTEGER NOT NULL DEFAULT 0,
  units           NUMERIC NOT NULL DEFAULT 0,
  latency_ms      INTEGER,
  error_code      TEXT,
  app_version     TEXT NOT NULL DEFAULT '',
  purpose         TEXT NOT NULL DEFAULT '',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at     TIMESTAMPTZ
);
CREATE INDEX usage_account ON usage_events (account_id, created_at DESC);
CREATE INDEX usage_created ON usage_events (created_at DESC);

-- 键值设置：上游网关地址、加密后的 Tokence Key 等。
CREATE TABLE settings (
  key         TEXT PRIMARY KEY,
  value       TEXT NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 官方技能上下架：覆盖客户端内置目录中某个档位的可见性。
CREATE TABLE skill_states (
  skill_id    TEXT PRIMARY KEY,
  listed      BOOLEAN NOT NULL DEFAULT true,
  note        TEXT NOT NULL DEFAULT '',
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 管理员（唯一一个）与操作日志。
CREATE TABLE admins (
  id             TEXT PRIMARY KEY,
  username       TEXT NOT NULL UNIQUE,
  password_hash  TEXT NOT NULL,
  token_version  INTEGER NOT NULL DEFAULT 1,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE audit_log (
  id          TEXT PRIMARY KEY,
  actor       TEXT NOT NULL,
  action      TEXT NOT NULL,
  target      TEXT NOT NULL DEFAULT '',
  detail      TEXT NOT NULL DEFAULT '',
  ip          TEXT NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX audit_created ON audit_log (created_at DESC);

-- 失败的登录/激活尝试，用于限流（按 IP 或用户名）。
CREATE TABLE attempts (
  id          BIGSERIAL PRIMARY KEY,
  scope       TEXT NOT NULL,
  subject     TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX attempts_lookup ON attempts (scope, subject, created_at DESC)
