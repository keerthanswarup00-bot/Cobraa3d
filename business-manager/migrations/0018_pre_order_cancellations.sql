CREATE TABLE order_advance_refunds (
  order_id TEXT PRIMARY KEY REFERENCES pre_orders(id),
  amount_paise INTEGER NOT NULL CHECK(amount_paise>0),
  method TEXT NOT NULL CHECK(method IN ('upi','cash','card')),
  reason TEXT NOT NULL,actor TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TRIGGER order_advance_refund_guard BEFORE INSERT ON order_advance_refunds BEGIN
  SELECT CASE WHEN (SELECT delivery_status FROM pre_orders WHERE id=NEW.order_id)='cancelled'
    OR EXISTS(SELECT 1 FROM sales WHERE order_id=NEW.order_id)
    OR NEW.amount_paise<>(SELECT COALESCE(SUM(amount_paise),0) FROM payments WHERE order_id=NEW.order_id)
    THEN RAISE(ABORT,'The refund must match all advances on an open pre-order') END;
END;
DROP TRIGGER order_status_guard;
CREATE TRIGGER order_status_guard BEFORE UPDATE ON pre_orders BEGIN
  SELECT CASE WHEN EXISTS(SELECT 1 FROM sales WHERE order_id=OLD.id)
    OR OLD.delivery_status='cancelled'
    OR (NEW.delivery_status='cancelled' AND EXISTS(SELECT 1 FROM payments WHERE order_id=OLD.id)
        AND NOT EXISTS(SELECT 1 FROM order_advance_refunds WHERE order_id=OLD.id))
    THEN RAISE(ABORT,'Closed orders or orders with retained payments cannot be cancelled or changed') END;
END;
