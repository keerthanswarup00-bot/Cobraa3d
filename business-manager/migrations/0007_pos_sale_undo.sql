ALTER TABLE sales ADD COLUMN voided_at TEXT;
ALTER TABLE sales ADD COLUMN voided_by TEXT;

DROP TRIGGER inventory_guard;
CREATE TRIGGER inventory_guard BEFORE INSERT ON inventory_movements BEGIN
  SELECT CASE WHEN
    (SELECT reserved FROM stock WHERE variant_id=NEW.variant_id) + NEW.reserved_delta < 0 OR
    (NEW.physical_delta - NEW.reserved_delta < 0
      AND (SELECT available FROM stock WHERE variant_id=NEW.variant_id) + NEW.physical_delta - NEW.reserved_delta < 0
      AND NOT (NEW.kind='sale' AND NEW.reserved_delta=0 AND NOT EXISTS (
        SELECT 1 FROM sales WHERE id=NEW.source_id AND order_id IS NOT NULL
      )))
    THEN RAISE(ABORT,'Insufficient stock') END;
END;

CREATE TRIGGER reverse_pos_sale AFTER UPDATE OF voided_at ON sales
WHEN OLD.voided_at IS NULL AND NEW.voided_at IS NOT NULL AND NEW.order_id IS NULL BEGIN
  INSERT INTO inventory_movements(id,variant_id,physical_delta,reserved_delta,kind,source_id,notes,actor,created_at)
    SELECT lower(hex(randomblob(16))),variant_id,-physical_delta,0,'return','undo:'||NEW.id,'POS sale undone',NEW.voided_by,NEW.voided_at
    FROM inventory_movements WHERE kind='sale' AND source_id=NEW.id;
  INSERT INTO audit_log(id,actor,action,record_id,created_at)
    VALUES (lower(hex(randomblob(16))),NEW.voided_by,'sale.undo',NEW.id,NEW.voided_at);
END;
