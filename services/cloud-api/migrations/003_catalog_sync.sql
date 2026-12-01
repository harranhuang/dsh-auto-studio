-- P4.5：标记价格是否由上游公开价目表自动同步（同步的价格不应在后台手改）。
ALTER TABLE models ADD COLUMN price_synced BOOLEAN NOT NULL DEFAULT false;
