-- 算力充值码（与时长卡密完全分离）。金额单位：微元。明文只在生成时返回一次。
-- 面额固定档：20 / 50 / 100 / 200 / 500 元。

CREATE TABLE recharge_codes (
  id            TEXT PRIMARY KEY,
  code_hash     TEXT NOT NULL UNIQUE,  -- HMAC-SHA256 hex，与 cards 同一密钥
  code_hint     TEXT NOT NULL,         -- 末 4 位明文，用于列表展示
  amount_micro  BIGINT NOT NULL CHECK (amount_micro > 0),
  status        TEXT NOT NULL DEFAULT 'unused' CHECK (status IN ('unused', 'redeemed', 'disabled')),
  batch_id      TEXT NOT NULL DEFAULT '',
  note          TEXT NOT NULL DEFAULT '',
  redeemed_by   TEXT REFERENCES accounts(id),
  redeemed_at   TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX recharge_codes_batch ON recharge_codes (batch_id);
CREATE INDEX recharge_codes_status ON recharge_codes (status);

-- 流水类型新增 redeem（算力码兑换入账）。001 里的内联 CHECK 由 Postgres 自动命名为 ledger_kind_check。
ALTER TABLE ledger DROP CONSTRAINT ledger_kind_check;
ALTER TABLE ledger ADD CONSTRAINT ledger_kind_check CHECK (kind IN ('admin_credit', 'admin_debit', 'hold', 'settle', 'release', 'redeem'));

-- 充值跳转链接（发卡网 URL）：存在现有 settings 表里，key 固定。
INSERT INTO settings (key, value, updated_at)
  VALUES ('recharge.url', '', now())
  ON CONFLICT (key) DO NOTHING;
