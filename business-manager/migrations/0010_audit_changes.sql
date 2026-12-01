CREATE TABLE audit_changes (
  id TEXT PRIMARY KEY,
  actor TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  entity TEXT NOT NULL,
  record_id TEXT NOT NULL,
  old_value TEXT CHECK(old_value IS NULL OR json_valid(old_value)),
  new_value TEXT CHECK(new_value IS NULL OR json_valid(new_value))
);
CREATE INDEX audit_changes_date ON audit_changes(created_at DESC,id DESC);
CREATE INDEX audit_changes_entity_date ON audit_changes(entity,created_at DESC,id DESC);
CREATE TABLE audit_context (
  id INTEGER PRIMARY KEY CHECK(id=1),
  actor TEXT NOT NULL,
  suppressed INTEGER NOT NULL DEFAULT 0 CHECK(suppressed IN (0,1))
);

CREATE TRIGGER audit_price_insert AFTER INSERT ON product_variants
WHEN COALESCE((SELECT suppressed FROM audit_context WHERE id=1),0)=0 AND (NEW.retail_paise IS NOT NULL OR NEW.stall_paise IS NOT NULL OR NEW.wholesale_paise IS NOT NULL) BEGIN
  INSERT INTO audit_changes(id,actor,entity,record_id,old_value,new_value)
    SELECT lower(hex(randomblob(16))),COALESCE((SELECT actor FROM audit_context WHERE id=1),'system'),'price',NEW.id,NULL,json_object('retail',NEW.retail_paise,'stall',NEW.stall_paise,'wholesale',NEW.wholesale_paise);
END;

CREATE TRIGGER audit_price_update AFTER UPDATE OF retail_paise,stall_paise,wholesale_paise ON product_variants
WHEN COALESCE((SELECT suppressed FROM audit_context WHERE id=1),0)=0 AND (OLD.retail_paise IS NOT NEW.retail_paise OR OLD.stall_paise IS NOT NEW.stall_paise OR OLD.wholesale_paise IS NOT NEW.wholesale_paise) BEGIN
  INSERT INTO audit_changes(id,actor,entity,record_id,old_value,new_value)
    SELECT lower(hex(randomblob(16))),COALESCE((SELECT actor FROM audit_context WHERE id=1),'system'),'price',NEW.id,json_object('retail',OLD.retail_paise,'stall',OLD.stall_paise,'wholesale',OLD.wholesale_paise),json_object('retail',NEW.retail_paise,'stall',NEW.stall_paise,'wholesale',NEW.wholesale_paise);
END;

CREATE TRIGGER audit_inventory_movement AFTER INSERT ON inventory_movements
WHEN COALESCE((SELECT suppressed FROM audit_context WHERE id=1),0)=0 BEGIN
  INSERT INTO audit_changes(id,actor,entity,record_id,old_value,new_value)
    SELECT lower(hex(randomblob(16))),NEW.actor,'inventory',NEW.variant_id,json_object('physical',physical-NEW.physical_delta,'reserved',reserved-NEW.reserved_delta),json_object('physical',physical,'reserved',reserved,'movement',NEW.kind,'reason',NEW.notes,'source',NEW.source_id) FROM stock WHERE variant_id=NEW.variant_id;
END;

CREATE TRIGGER audit_filament_stock AFTER INSERT ON filament_movements
WHEN COALESCE((SELECT suppressed FROM audit_context WHERE id=1),0)=0 AND (NEW.adjustment_mg<>0) BEGIN
  INSERT INTO audit_changes(id,actor,entity,record_id,old_value,new_value)
    SELECT lower(hex(randomblob(16))),NEW.actor,'inventory',NEW.spool_id,json_object('remaining_mg',remaining_mg-NEW.adjustment_mg+NEW.model_mg+NEW.supports_mg+NEW.purge_mg+NEW.failed_mg),json_object('remaining_mg',remaining_mg,'movement_id',NEW.id,'reason',NEW.notes) FROM spool_stock WHERE id=NEW.spool_id;
END;

CREATE TRIGGER audit_payment AFTER INSERT ON payments
WHEN COALESCE((SELECT suppressed FROM audit_context WHERE id=1),0)=0 BEGIN
  INSERT INTO audit_changes(id,actor,entity,record_id,old_value,new_value)
    SELECT lower(hex(randomblob(16))),COALESCE((SELECT actor FROM audit_context WHERE id=1),'system'),'payment',NEW.id,NULL,json_object('amount_paise',NEW.amount_paise,'method',NEW.method,'sale_id',NEW.sale_id,'order_id',NEW.order_id,'active',1);
END;

CREATE TRIGGER audit_payment_void AFTER UPDATE OF voided_at ON sales
WHEN COALESCE((SELECT suppressed FROM audit_context WHERE id=1),0)=0 AND (OLD.voided_at IS NULL AND NEW.voided_at IS NOT NULL) BEGIN
  INSERT INTO audit_changes(id,actor,entity,record_id,old_value,new_value)
    SELECT lower(hex(randomblob(16))),NEW.voided_by,'payment',p.id,json_object('amount_paise',p.amount_paise,'method',p.method,'sale_id',p.sale_id,'order_id',p.order_id,'active',1),json_object('amount_paise',p.amount_paise,'method',p.method,'sale_id',p.sale_id,'order_id',p.order_id,'active',0) FROM payments p WHERE p.sale_id=NEW.id;
END;

CREATE TRIGGER audit_costing AFTER INSERT ON product_costing_versions
WHEN COALESCE((SELECT suppressed FROM audit_context WHERE id=1),0)=0 BEGIN
  INSERT INTO audit_changes(id,actor,entity,record_id,old_value,new_value)
    SELECT lower(hex(randomblob(16))),NEW.actor,'costing',NEW.product_id,(SELECT json_object('version',version,'unit_paise',unit_paise,'snapshot',json(snapshot)) FROM product_costing_versions WHERE product_id=NEW.product_id AND version<NEW.version ORDER BY version DESC LIMIT 1),json_object('version',NEW.version,'unit_paise',NEW.unit_paise,'snapshot',json(NEW.snapshot));
END;

CREATE TRIGGER audit_business_settings_insert AFTER INSERT ON business_settings
WHEN COALESCE((SELECT suppressed FROM audit_context WHERE id=1),0)=0 BEGIN
  INSERT INTO audit_changes(id,actor,entity,record_id,old_value,new_value)
    SELECT lower(hex(randomblob(16))),COALESCE((SELECT actor FROM audit_context WHERE id=1),'system'),'settings','business',NULL,NEW.value;
END;

CREATE TRIGGER audit_business_settings_update AFTER UPDATE ON business_settings
WHEN COALESCE((SELECT suppressed FROM audit_context WHERE id=1),0)=0 AND (OLD.value IS NOT NEW.value) BEGIN
  INSERT INTO audit_changes(id,actor,entity,record_id,old_value,new_value)
    SELECT lower(hex(randomblob(16))),COALESCE((SELECT actor FROM audit_context WHERE id=1),'system'),'settings','business',OLD.value,NEW.value;
END;

CREATE TRIGGER audit_sheets_settings_insert AFTER INSERT ON sheets_settings
WHEN COALESCE((SELECT suppressed FROM audit_context WHERE id=1),0)=0 BEGIN
  INSERT INTO audit_changes(id,actor,entity,record_id,old_value,new_value)
    SELECT lower(hex(randomblob(16))),COALESCE((SELECT actor FROM audit_context WHERE id=1),'system'),'settings','sheets',NULL,json_object('workbook',NEW.workbook,'modules',json(NEW.modules),'automatic',NEW.automatic,'two_way',NEW.two_way);
END;

CREATE TRIGGER audit_sheets_settings_update AFTER UPDATE ON sheets_settings
WHEN COALESCE((SELECT suppressed FROM audit_context WHERE id=1),0)=0 AND (OLD.workbook IS NOT NEW.workbook OR OLD.modules IS NOT NEW.modules OR OLD.automatic IS NOT NEW.automatic OR OLD.two_way IS NOT NEW.two_way) BEGIN
  INSERT INTO audit_changes(id,actor,entity,record_id,old_value,new_value)
    SELECT lower(hex(randomblob(16))),COALESCE((SELECT actor FROM audit_context WHERE id=1),'system'),'settings','sheets',json_object('workbook',OLD.workbook,'modules',json(OLD.modules),'automatic',OLD.automatic,'two_way',OLD.two_way),json_object('workbook',NEW.workbook,'modules',json(NEW.modules),'automatic',NEW.automatic,'two_way',NEW.two_way);
END;
