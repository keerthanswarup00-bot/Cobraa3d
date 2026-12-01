ALTER TABLE sales ADD COLUMN offline_replay INTEGER NOT NULL DEFAULT 0 CHECK(offline_replay IN (0,1));
CREATE TRIGGER offline_sale_stock BEFORE INSERT ON sale_items
WHEN COALESCE((SELECT suppressed FROM audit_context WHERE id=1),0)=0
  AND (SELECT offline_replay FROM sales WHERE id=NEW.sale_id)=1
  AND COALESCE((SELECT available FROM stock WHERE variant_id=NEW.variant_id),0)<NEW.quantity
BEGIN
  SELECT RAISE(ABORT,'Offline sale stock conflict');
END;
