-- P4.5：模型可指定使用哪个上游 Key 槽位（空表示按模型类型选择），并带一段给管家看的用法说明。
ALTER TABLE models ADD COLUMN key_slot TEXT CHECK (key_slot IS NULL OR key_slot IN ('steward', 'text', 'image', 'video'));
ALTER TABLE models ADD COLUMN usage_guide TEXT NOT NULL DEFAULT '';
