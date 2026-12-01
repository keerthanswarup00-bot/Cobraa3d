ALTER TABLE sales ADD COLUMN customer_id TEXT REFERENCES customers(id);
CREATE INDEX sale_customer ON sales(customer_id);
CREATE TABLE quotations (
  id TEXT PRIMARY KEY,customer_id TEXT NOT NULL REFERENCES customers(id),description TEXT NOT NULL,
  product_id TEXT REFERENCES products(id),quantity INTEGER NOT NULL CHECK(quantity>0),
  total_paise INTEGER CHECK(total_paise>=0),notes TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','sent','accepted','cancelled')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
