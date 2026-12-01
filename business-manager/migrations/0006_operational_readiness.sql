ALTER TABLE products ADD COLUMN lifecycle TEXT NOT NULL DEFAULT 'active'
  CHECK(lifecycle IN ('concept','prototype','costing_pending','ready_for_sale','active','archived'));
ALTER TABLE products ADD COLUMN fulfilment TEXT NOT NULL DEFAULT 'ready_stock'
  CHECK(fulfilment IN ('ready_stock','made_to_order','custom_product','display_sample'));
UPDATE products SET lifecycle=CASE WHEN archived=1 THEN 'archived'
  WHEN NOT EXISTS(SELECT 1 FROM product_costing_versions WHERE product_id=products.id) THEN 'costing_pending'
  ELSE 'active' END;

CREATE TABLE historical_records (
  id TEXT PRIMARY KEY, source TEXT NOT NULL, tab TEXT NOT NULL, source_row INTEGER NOT NULL,
  raw TEXT NOT NULL CHECK(json_valid(raw)), kind TEXT NOT NULL CHECK(kind IN ('sale','expense','investment','reference')),
  month TEXT, occurred_on TEXT, description TEXT NOT NULL,
  amount_paise INTEGER CHECK(amount_paise>=0), quantity INTEGER CHECK(quantity>0),
  product_id TEXT REFERENCES products(id), cogs_paise INTEGER CHECK(cogs_paise>=0),
  classification TEXT NOT NULL CHECK(classification IN ('operating','production','capital','inventory')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','excluded')),
  flag TEXT NOT NULL DEFAULT '', review_note TEXT NOT NULL DEFAULT '',
  reviewed_by TEXT, reviewed_at TEXT, UNIQUE(source,tab,source_row),
  CHECK(status<>'approved' OR (kind<>'reference' AND amount_paise IS NOT NULL
    AND month IS NOT NULL AND (kind<>'sale' OR quantity IS NOT NULL)))
);
CREATE INDEX historical_report ON historical_records(status,month,occurred_on);
CREATE INDEX historical_match ON historical_records(kind,month,amount_paise,description);

CREATE TABLE onboarding_steps (
  step TEXT PRIMARY KEY, complete INTEGER NOT NULL CHECK(complete IN (0,1)), notes TEXT NOT NULL,
  updated_at TEXT NOT NULL, actor TEXT NOT NULL
);
CREATE TABLE accessory_presets (
  id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, components TEXT NOT NULL CHECK(json_valid(components))
);
CREATE TABLE printers (
  id TEXT PRIMARY KEY,name TEXT NOT NULL UNIQUE,active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1))
);
CREATE TABLE production_jobs (
  id TEXT PRIMARY KEY,variant_id TEXT NOT NULL REFERENCES product_variants(id),order_id TEXT REFERENCES pre_orders(id),
  printer_id TEXT REFERENCES printers(id),quantity INTEGER NOT NULL CHECK(quantity>0),
  estimated_minutes INTEGER CHECK(estimated_minutes>=0),materials TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','printing','failed','completed','cancelled')),
  batch_id TEXT UNIQUE REFERENCES production_batches(id),notes TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
