CREATE TABLE sale_refunds (
  id TEXT PRIMARY KEY,sale_id TEXT NOT NULL REFERENCES sales(id),
  sale_item_id TEXT REFERENCES sale_items(id),replacement_sale_id TEXT REFERENCES sales(id),
  amount_paise INTEGER NOT NULL CHECK(amount_paise>=0),
  return_quantity INTEGER NOT NULL CHECK(return_quantity>=0),
  method TEXT NOT NULL CHECK(method IN ('upi','cash','card')),
  reason TEXT NOT NULL,actor TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK(amount_paise>0 OR return_quantity>0 OR replacement_sale_id IS NOT NULL),
  CHECK(return_quantity=0 OR sale_item_id IS NOT NULL),
  CHECK(replacement_sale_id IS NULL OR replacement_sale_id<>sale_id)
);
CREATE INDEX sale_refunds_sale ON sale_refunds(sale_id,created_at);
CREATE TRIGGER refund_sale_guard BEFORE INSERT ON sale_refunds BEGIN
  SELECT CASE WHEN (SELECT voided_at IS NOT NULL FROM sales WHERE id=NEW.sale_id) OR
    NEW.amount_paise+COALESCE((SELECT SUM(amount_paise) FROM sale_refunds WHERE sale_id=NEW.sale_id),0)>
      (SELECT total_paise FROM sales WHERE id=NEW.sale_id)
    THEN RAISE(ABORT,'Refund exceeds the sale balance or the sale was undone') END;
  SELECT CASE WHEN NEW.sale_item_id IS NOT NULL AND NOT EXISTS(
      SELECT 1 FROM sale_items WHERE id=NEW.sale_item_id AND sale_id=NEW.sale_id AND (NEW.return_quantity=0 OR variant_id IS NOT NULL))
    OR NEW.return_quantity+COALESCE((SELECT SUM(return_quantity) FROM sale_refunds WHERE sale_item_id=NEW.sale_item_id),0)>
      (SELECT quantity FROM sale_items WHERE id=NEW.sale_item_id)
    THEN RAISE(ABORT,'Return quantity exceeds the sale item or cannot be restocked') END;
  SELECT CASE WHEN EXISTS(SELECT 1 FROM sales WHERE id=NEW.replacement_sale_id AND voided_at IS NOT NULL)
    THEN RAISE(ABORT,'The replacement sale was undone') END;
END;
CREATE TRIGGER refund_blocks_undo BEFORE UPDATE OF voided_at ON sales
WHEN NEW.voided_at IS NOT NULL AND OLD.voided_at IS NULL AND EXISTS(
  SELECT 1 FROM sale_refunds WHERE sale_id=OLD.id OR replacement_sale_id=OLD.id)
BEGIN
  SELECT RAISE(ABORT,'A sale linked to a refund or exchange cannot be undone');
END;
