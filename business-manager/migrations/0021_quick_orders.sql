ALTER TABLE pre_orders ADD COLUMN request_hash TEXT;
ALTER TABLE pre_order_items ADD COLUMN discount_paise INTEGER NOT NULL DEFAULT 0
  CHECK(discount_paise BETWEEN 0 AND quantity*price_paise);
ALTER TABLE pre_order_items ADD COLUMN costing_pending INTEGER NOT NULL DEFAULT 0
  CHECK(costing_pending IN (0,1));

DROP TRIGGER payment_guard;
CREATE TRIGGER payment_guard BEFORE INSERT ON payments WHEN NEW.order_id IS NOT NULL BEGIN
  SELECT CASE WHEN EXISTS(SELECT 1 FROM sales WHERE order_id=NEW.order_id)
    OR (SELECT delivery_status FROM pre_orders WHERE id=NEW.order_id)='cancelled'
    OR NEW.amount_paise + (SELECT COALESCE(SUM(amount_paise),0) FROM payments WHERE order_id=NEW.order_id)
       > (SELECT SUM(quantity*price_paise-discount_paise) FROM pre_order_items WHERE order_id=NEW.order_id)
    THEN RAISE(ABORT,'Order payment exceeds balance or order is closed') END;
END;

DROP TRIGGER order_sale_guard;
CREATE TRIGGER order_sale_guard BEFORE INSERT ON sales WHEN NEW.order_id IS NOT NULL BEGIN
  SELECT CASE WHEN EXISTS(SELECT 1 FROM pre_order_items WHERE order_id=NEW.order_id AND costing_pending=1)
    THEN RAISE(ABORT,'Order costing is pending') END;
  SELECT CASE WHEN (SELECT delivery_status FROM pre_orders WHERE id=NEW.order_id)<>'delivered'
    OR NEW.total_paise <> (SELECT SUM(quantity*price_paise-discount_paise) FROM pre_order_items WHERE order_id=NEW.order_id)
    OR NEW.total_paise <> (SELECT COALESCE(SUM(amount_paise),0) FROM payments WHERE order_id=NEW.order_id)
    THEN RAISE(ABORT,'Order must be delivered and paid') END;
END;

CREATE TRIGGER order_item_edit_guard BEFORE UPDATE ON pre_order_items BEGIN
  SELECT CASE WHEN EXISTS(SELECT 1 FROM sales WHERE order_id=OLD.order_id)
    OR (SELECT delivery_status FROM pre_orders WHERE id=OLD.order_id)='cancelled'
    OR (NEW.quantity*NEW.price_paise-NEW.discount_paise) +
       (SELECT COALESCE(SUM(quantity*price_paise-discount_paise),0) FROM pre_order_items
          WHERE order_id=OLD.order_id AND id<>OLD.id)
       < (SELECT COALESCE(SUM(amount_paise),0) FROM payments WHERE order_id=OLD.order_id)
    THEN RAISE(ABORT,'Order total cannot be below payments or changed on a closed order') END;
END;
