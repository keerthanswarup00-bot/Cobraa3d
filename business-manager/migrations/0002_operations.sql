CREATE TABLE stall_events (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, venue TEXT NOT NULL,
  starts_on TEXT NOT NULL, ends_on TEXT NOT NULL CHECK(ends_on >= starts_on),
  opening_stock TEXT NOT NULL CHECK(json_valid(opening_stock)), closing_stock TEXT CHECK(json_valid(closing_stock)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE expenses (
  id TEXT PRIMARY KEY, event_id TEXT REFERENCES stall_events(id), category TEXT NOT NULL,
  amount_paise INTEGER NOT NULL CHECK(amount_paise >= 0), incurred_on TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE customers (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, phone TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE pre_orders (
  id TEXT PRIMARY KEY, customer_id TEXT NOT NULL REFERENCES customers(id), event_id TEXT REFERENCES stall_events(id),
  customization TEXT NOT NULL, delivery_on TEXT NOT NULL, delivery_method TEXT NOT NULL, notes TEXT NOT NULL,
  production_status TEXT NOT NULL DEFAULT 'pending' CHECK(production_status IN ('pending','in_progress','ready')),
  delivery_status TEXT NOT NULL DEFAULT 'pending' CHECK(delivery_status IN ('pending','dispatched','delivered','cancelled')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE pre_order_items (
  id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES pre_orders(id), variant_id TEXT REFERENCES product_variants(id),
  name TEXT NOT NULL, quantity INTEGER NOT NULL CHECK(quantity > 0), price_paise INTEGER NOT NULL CHECK(price_paise >= 0),
  cost_paise INTEGER NOT NULL CHECK(cost_paise >= 0)
);
CREATE TABLE sales (
  id TEXT PRIMARY KEY, event_id TEXT REFERENCES stall_events(id), order_id TEXT UNIQUE REFERENCES pre_orders(id),
  request_hash TEXT NOT NULL, total_paise INTEGER NOT NULL CHECK(total_paise >= 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE sale_items (
  id TEXT PRIMARY KEY, sale_id TEXT NOT NULL REFERENCES sales(id), variant_id TEXT REFERENCES product_variants(id),
  name TEXT NOT NULL, quantity INTEGER NOT NULL CHECK(quantity > 0),
  price_paise INTEGER NOT NULL CHECK(price_paise >= 0), cost_paise INTEGER NOT NULL CHECK(cost_paise >= 0),
  discount_paise INTEGER NOT NULL CHECK(discount_paise BETWEEN 0 AND quantity * price_paise)
);
CREATE TABLE payments (
  id TEXT PRIMARY KEY, sale_id TEXT REFERENCES sales(id), order_id TEXT REFERENCES pre_orders(id),
  method TEXT NOT NULL CHECK(method IN ('upi','cash','card')),
  amount_paise INTEGER NOT NULL CHECK(amount_paise > 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK((sale_id IS NULL) <> (order_id IS NULL))
);
CREATE TABLE production_batches (
  id TEXT PRIMARY KEY, variant_id TEXT NOT NULL REFERENCES product_variants(id), quantity INTEGER NOT NULL CHECK(quantity > 0),
  cost_paise INTEGER NOT NULL CHECK(cost_paise >= 0), notes TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE inventory_movements (
  id TEXT PRIMARY KEY, variant_id TEXT NOT NULL REFERENCES product_variants(id),
  physical_delta INTEGER NOT NULL, reserved_delta INTEGER NOT NULL DEFAULT 0,
  kind TEXT NOT NULL CHECK(kind IN ('production','damage','return','adjustment','reserve','release','sale')),
  source_id TEXT NOT NULL, notes TEXT NOT NULL, actor TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(variant_id,kind,source_id)
);
CREATE INDEX inventory_variant ON inventory_movements(variant_id);
CREATE INDEX sale_date ON sales(created_at);
CREATE INDEX sale_event ON sales(event_id);
CREATE INDEX sale_items_sale ON sale_items(sale_id);
CREATE INDEX payments_sale ON payments(sale_id);
CREATE INDEX payments_order ON payments(order_id);
CREATE INDEX items_order ON pre_order_items(order_id);
CREATE INDEX expenses_date ON expenses(incurred_on,event_id);
CREATE VIEW stock AS
  SELECT v.id AS variant_id, COALESCE(SUM(m.physical_delta),0) AS physical,
    COALESCE(SUM(m.reserved_delta),0) AS reserved,
    COALESCE(SUM(m.physical_delta - m.reserved_delta),0) AS available
  FROM product_variants v LEFT JOIN inventory_movements m ON m.variant_id=v.id GROUP BY v.id;
CREATE TRIGGER inventory_guard BEFORE INSERT ON inventory_movements BEGIN
  SELECT CASE WHEN
    (SELECT reserved FROM stock WHERE variant_id=NEW.variant_id) + NEW.reserved_delta < 0 OR
    (SELECT available FROM stock WHERE variant_id=NEW.variant_id) + NEW.physical_delta - NEW.reserved_delta < 0
    THEN RAISE(ABORT,'Insufficient stock') END;
END;
CREATE TRIGGER payment_guard BEFORE INSERT ON payments WHEN NEW.order_id IS NOT NULL BEGIN
  SELECT CASE WHEN EXISTS(SELECT 1 FROM sales WHERE order_id=NEW.order_id)
    OR (SELECT delivery_status FROM pre_orders WHERE id=NEW.order_id)='cancelled'
    OR NEW.amount_paise + (SELECT COALESCE(SUM(amount_paise),0) FROM payments WHERE order_id=NEW.order_id)
       > (SELECT SUM(quantity*price_paise) FROM pre_order_items WHERE order_id=NEW.order_id)
    THEN RAISE(ABORT,'Order payment exceeds balance or order is closed') END;
END;
CREATE TRIGGER order_sale_guard BEFORE INSERT ON sales WHEN NEW.order_id IS NOT NULL BEGIN
  SELECT CASE WHEN (SELECT delivery_status FROM pre_orders WHERE id=NEW.order_id)<>'delivered'
    OR NEW.total_paise <> (SELECT SUM(quantity*price_paise) FROM pre_order_items WHERE order_id=NEW.order_id)
    OR NEW.total_paise <> (SELECT COALESCE(SUM(amount_paise),0) FROM payments WHERE order_id=NEW.order_id)
    THEN RAISE(ABORT,'Order must be delivered and paid') END;
END;
CREATE TRIGGER order_status_guard BEFORE UPDATE ON pre_orders BEGIN
  SELECT CASE WHEN EXISTS(SELECT 1 FROM sales WHERE order_id=OLD.id)
    OR OLD.delivery_status='cancelled'
    OR (NEW.delivery_status='cancelled' AND EXISTS(SELECT 1 FROM payments WHERE order_id=OLD.id))
    THEN RAISE(ABORT,'Closed orders or orders with retained payments cannot be cancelled or changed') END;
END;
CREATE TRIGGER event_sale_guard BEFORE INSERT ON sales WHEN NEW.event_id IS NOT NULL AND NEW.order_id IS NULL BEGIN
  SELECT CASE WHEN (SELECT closing_stock FROM stall_events WHERE id=NEW.event_id) IS NOT NULL
    THEN RAISE(ABORT,'This stall event is closed') END;
END;
