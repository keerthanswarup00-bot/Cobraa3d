ALTER TABLE filament_spools ADD COLUMN opening INTEGER NOT NULL DEFAULT 0 CHECK(opening IN (0,1));
CREATE TABLE opening_receivables (
  id TEXT PRIMARY KEY,customer_id TEXT NOT NULL REFERENCES customers(id),
  opened_on TEXT NOT NULL,amount_paise INTEGER NOT NULL CHECK(amount_paise>0),
  reference TEXT NOT NULL,actor TEXT NOT NULL,UNIQUE(customer_id,reference)
);
CREATE TABLE opening_collections (
  id TEXT PRIMARY KEY,receivable_id TEXT NOT NULL REFERENCES opening_receivables(id),
  received_on TEXT NOT NULL,amount_paise INTEGER NOT NULL CHECK(amount_paise>0),
  method TEXT NOT NULL CHECK(method IN ('upi','cash','card','bank')),actor TEXT NOT NULL
);
CREATE INDEX opening_collections_receivable ON opening_collections(receivable_id,received_on);
CREATE TRIGGER opening_collection_guard BEFORE INSERT ON opening_collections BEGIN
  SELECT CASE WHEN NEW.received_on<(SELECT opened_on FROM opening_receivables WHERE id=NEW.receivable_id)
    OR NEW.amount_paise+COALESCE((SELECT SUM(amount_paise) FROM opening_collections WHERE receivable_id=NEW.receivable_id),0)>
    (SELECT amount_paise FROM opening_receivables WHERE id=NEW.receivable_id)
  THEN RAISE(ABORT,'Collection exceeds the opening balance or predates it') END;
END;
