ALTER TABLE sale_items ADD COLUMN depreciation_paise INTEGER CHECK(depreciation_paise>=0);
ALTER TABLE pre_order_items ADD COLUMN depreciation_paise INTEGER CHECK(depreciation_paise>=0);
ALTER TABLE production_batches ADD COLUMN depreciation_paise INTEGER CHECK(depreciation_paise>=0);
