CREATE TABLE expense_rules (
  id TEXT PRIMARY KEY, template TEXT NOT NULL CHECK(json_valid(template)),
  starts_on TEXT NOT NULL, ends_on TEXT, frequency TEXT NOT NULL CHECK(frequency IN ('weekly','monthly','yearly')),
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

ALTER TABLE expenses ADD COLUMN description TEXT NOT NULL DEFAULT '';
ALTER TABLE expenses ADD COLUMN supplier TEXT NOT NULL DEFAULT '';
ALTER TABLE expenses ADD COLUMN gstin TEXT NOT NULL DEFAULT '';
ALTER TABLE expenses ADD COLUMN gst_paise INTEGER NOT NULL DEFAULT 0 CHECK(gst_paise BETWEEN 0 AND amount_paise);
ALTER TABLE expenses ADD COLUMN gst_recoverable INTEGER NOT NULL DEFAULT 0 CHECK(gst_recoverable IN (0,1));
ALTER TABLE expenses ADD COLUMN payment_method TEXT NOT NULL DEFAULT 'unspecified' CHECK(payment_method IN ('unspecified','cash','upi','card','bank','other'));
ALTER TABLE expenses ADD COLUMN paid_on TEXT;
ALTER TABLE expenses ADD COLUMN invoice TEXT NOT NULL DEFAULT '';
ALTER TABLE expenses ADD COLUMN classification TEXT NOT NULL DEFAULT 'operating' CHECK(classification IN ('operating','production','capital','inventory'));
ALTER TABLE expenses ADD COLUMN product_id TEXT REFERENCES products(id);
ALTER TABLE expenses ADD COLUMN batch_id TEXT REFERENCES production_batches(id);
ALTER TABLE expenses ADD COLUMN rule_id TEXT REFERENCES expense_rules(id);
ALTER TABLE expenses ADD COLUMN version INTEGER NOT NULL DEFAULT 1 CHECK(version >= 1);
UPDATE expenses SET description=category,paid_on=incurred_on;
CREATE UNIQUE INDEX expense_occurrence ON expenses(rule_id,incurred_on);
CREATE INDEX expenses_category_date ON expenses(category,incurred_on);
CREATE INDEX expenses_paid ON expenses(paid_on);

CREATE TABLE expense_receipts (
  id TEXT PRIMARY KEY, expense_id TEXT NOT NULL REFERENCES expenses(id), name TEXT NOT NULL,
  mime TEXT NOT NULL CHECK(mime IN ('application/pdf','image/jpeg','image/png','image/webp')),
  content TEXT NOT NULL CHECK(length(content) BETWEEN 1 AND 1000000),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX receipts_expense ON expense_receipts(expense_id);

CREATE TABLE filament_spools (
  id TEXT PRIMARY KEY, brand TEXT NOT NULL, material TEXT NOT NULL, colour TEXT NOT NULL,
  purchased_on TEXT NOT NULL, supplier TEXT NOT NULL, net_mg INTEGER NOT NULL CHECK(net_mg > 0),
  cost_paise INTEGER NOT NULL CHECK(cost_paise >= 0), low_mg INTEGER NOT NULL CHECK(low_mg BETWEEN 0 AND net_mg),
  version INTEGER NOT NULL DEFAULT 1 CHECK(version >= 1),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
ALTER TABLE expenses ADD COLUMN spool_id TEXT REFERENCES filament_spools(id);
CREATE UNIQUE INDEX expense_spool_receipt ON expenses(spool_id);
ALTER TABLE pre_orders ADD COLUMN cancelled_at TEXT;
CREATE INDEX spools_purchased ON filament_spools(purchased_on);
ALTER TABLE production_batches ADD COLUMN request_hash TEXT;
ALTER TABLE production_batches ADD COLUMN kind TEXT NOT NULL DEFAULT 'finished' CHECK(kind IN ('finished','failed'));
CREATE INDEX production_variant ON production_batches(variant_id,created_at);
CREATE TABLE filament_movements (
  id TEXT PRIMARY KEY, spool_id TEXT NOT NULL REFERENCES filament_spools(id),
  batch_id TEXT REFERENCES production_batches(id), model_mg INTEGER NOT NULL DEFAULT 0 CHECK(model_mg >= 0),
  supports_mg INTEGER NOT NULL DEFAULT 0 CHECK(supports_mg >= 0),
  purge_mg INTEGER NOT NULL DEFAULT 0 CHECK(purge_mg >= 0),
  failed_mg INTEGER NOT NULL DEFAULT 0 CHECK(failed_mg >= 0),
  adjustment_mg INTEGER NOT NULL DEFAULT 0, cost_paise INTEGER NOT NULL DEFAULT 0 CHECK(cost_paise >= 0),
  notes TEXT NOT NULL, actor TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK((batch_id IS NULL AND adjustment_mg <> 0 AND model_mg+supports_mg+purge_mg+failed_mg=0)
    OR (batch_id IS NOT NULL AND adjustment_mg=0 AND model_mg+supports_mg+purge_mg+failed_mg>0)),
  UNIQUE(batch_id,spool_id)
);
CREATE INDEX filament_movement_spool ON filament_movements(spool_id);
CREATE VIEW spool_stock AS
  SELECT s.*, 1000.0*s.cost_paise/s.net_mg AS rate_paise,
    COALESCE(SUM(m.model_mg+m.supports_mg+m.purge_mg+m.failed_mg),0) AS consumed_mg,
    s.net_mg+COALESCE(SUM(m.adjustment_mg-m.model_mg-m.supports_mg-m.purge_mg-m.failed_mg),0) AS remaining_mg,
    CASE WHEN s.net_mg+COALESCE(SUM(m.adjustment_mg-m.model_mg-m.supports_mg-m.purge_mg-m.failed_mg),0)=0 THEN 'empty'
      WHEN s.net_mg+COALESCE(SUM(m.adjustment_mg-m.model_mg-m.supports_mg-m.purge_mg-m.failed_mg),0)<=s.low_mg THEN 'low'
      ELSE 'available' END AS status
  FROM filament_spools s LEFT JOIN filament_movements m ON m.spool_id=s.id GROUP BY s.id;
CREATE TRIGGER filament_balance_guard BEFORE INSERT ON filament_movements BEGIN
  SELECT CASE WHEN (SELECT remaining_mg FROM spool_stock WHERE id=NEW.spool_id)
    + NEW.adjustment_mg-NEW.model_mg-NEW.supports_mg-NEW.purge_mg-NEW.failed_mg
    NOT BETWEEN 0 AND (SELECT net_mg FROM filament_spools WHERE id=NEW.spool_id)
    THEN RAISE(ABORT,'Filament balance would be outside the spool capacity') END;
END;
CREATE TRIGGER filament_basis_guard BEFORE UPDATE ON filament_spools
WHEN (NEW.net_mg<>OLD.net_mg OR NEW.cost_paise<>OLD.cost_paise)
  AND EXISTS(SELECT 1 FROM filament_movements WHERE spool_id=OLD.id)
BEGIN
  SELECT RAISE(ABORT,'Spool cost and original weight are locked after a stock movement');
END;

CREATE TABLE sheets_settings (
  id INTEGER PRIMARY KEY CHECK(id=1), workbook TEXT NOT NULL, modules TEXT NOT NULL CHECK(json_valid(modules)),
  automatic INTEGER NOT NULL CHECK(automatic IN (0,1)), two_way INTEGER NOT NULL CHECK(two_way IN (0,1))
);
CREATE TABLE sheets_runs (
  id TEXT PRIMARY KEY, workbook TEXT NOT NULL, actor TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('running','success','conflicts','failed')),
  started_at TEXT NOT NULL, finished_at TEXT, message TEXT NOT NULL DEFAULT ''
);
CREATE INDEX sheets_runs_workbook ON sheets_runs(workbook,started_at DESC);
CREATE TABLE sheets_lock (id INTEGER PRIMARY KEY CHECK(id=1), owner TEXT NOT NULL, until_at TEXT NOT NULL);
CREATE TABLE sheets_submissions (
  workbook TEXT NOT NULL, module TEXT NOT NULL, id TEXT NOT NULL, payload TEXT NOT NULL,
  record_id TEXT NOT NULL, version INTEGER NOT NULL CHECK(version >= 1),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY(workbook,module,id)
);
CREATE TRIGGER expense_batch_product_insert BEFORE INSERT ON expenses
WHEN NEW.batch_id IS NOT NULL AND NEW.product_id IS NOT NULL
BEGIN
  SELECT CASE WHEN NEW.product_id<>(SELECT v.product_id FROM production_batches b
    JOIN product_variants v ON v.id=b.variant_id WHERE b.id=NEW.batch_id)
    THEN RAISE(ABORT,'Expense product does not match the production batch') END;
END;
CREATE TRIGGER expense_batch_product_update BEFORE UPDATE OF batch_id,product_id ON expenses
WHEN NEW.batch_id IS NOT NULL AND NEW.product_id IS NOT NULL
BEGIN
  SELECT CASE WHEN NEW.product_id<>(SELECT v.product_id FROM production_batches b
    JOIN product_variants v ON v.id=b.variant_id WHERE b.id=NEW.batch_id)
    THEN RAISE(ABORT,'Expense product does not match the production batch') END;
END;
CREATE TRIGGER recurring_occurrence_date BEFORE UPDATE OF incurred_on ON expenses
WHEN OLD.rule_id IS NOT NULL AND NEW.incurred_on<>OLD.incurred_on
BEGIN
  SELECT RAISE(ABORT,'Recurring expense dates come from the rule');
END;

CREATE TRIGGER expense_spool_insert BEFORE INSERT ON expenses
WHEN (NEW.classification='inventory')<>(NEW.spool_id IS NOT NULL)
BEGIN
  SELECT RAISE(ABORT,'Inventory expense must reference an existing spool purchase');
END;
CREATE TRIGGER expense_spool_update BEFORE UPDATE OF classification,spool_id ON expenses
WHEN (NEW.classification='inventory')<>(NEW.spool_id IS NOT NULL)
BEGIN
  SELECT RAISE(ABORT,'Inventory expense must reference an existing spool purchase');
END;
