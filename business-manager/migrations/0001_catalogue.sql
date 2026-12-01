CREATE TABLE business_settings (
  id INTEGER PRIMARY KEY CHECK(id = 1), value TEXT NOT NULL CHECK(json_valid(value)),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE materials (
  id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, rate_paise INTEGER NOT NULL CHECK(rate_paise >= 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
INSERT INTO materials (id,name,rate_paise) VALUES ('pla-basic','PLA Basic',130);
CREATE TABLE products (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, sku TEXT NOT NULL COLLATE NOCASE UNIQUE,
  category TEXT NOT NULL, material TEXT NOT NULL, image_url TEXT,
  archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX products_filter ON products(archived,category,name);
CREATE TABLE product_variants (
  id TEXT PRIMARY KEY, product_id TEXT NOT NULL REFERENCES products(id), name TEXT NOT NULL,
  retail_paise INTEGER CHECK(retail_paise >= 0), stall_paise INTEGER CHECK(stall_paise >= 0),
  wholesale_paise INTEGER CHECK(wholesale_paise >= 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(product_id,id)
);
CREATE INDEX variants_product ON product_variants(product_id,active);
CREATE TABLE product_costing_versions (
  version INTEGER PRIMARY KEY AUTOINCREMENT, product_id TEXT NOT NULL REFERENCES products(id),
  snapshot TEXT NOT NULL CHECK(json_valid(snapshot)), unit_paise INTEGER NOT NULL CHECK(unit_paise >= 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), actor TEXT NOT NULL
);
CREATE INDEX costing_latest ON product_costing_versions(product_id,version DESC);
CREATE TABLE audit_log (
  id TEXT PRIMARY KEY, actor TEXT NOT NULL, action TEXT NOT NULL, record_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
