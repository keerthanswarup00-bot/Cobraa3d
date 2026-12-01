CREATE TABLE quotation_orders (
  quotation_id TEXT PRIMARY KEY REFERENCES quotations(id),
  order_id TEXT NOT NULL UNIQUE REFERENCES pre_orders(id)
);
CREATE TRIGGER quotation_order_guard BEFORE INSERT ON quotation_orders BEGIN
  SELECT CASE WHEN NOT EXISTS(
    SELECT 1 FROM quotations q JOIN pre_orders o ON o.id=NEW.order_id
    JOIN pre_order_items i ON i.order_id=o.id
    WHERE q.id=NEW.quotation_id AND q.status='accepted' AND q.customer_id=o.customer_id
      AND q.quantity=i.quantity AND q.total_paise=i.price_paise*i.quantity)
    THEN RAISE(ABORT,'The pre-order must match the accepted quotation') END;
END;
