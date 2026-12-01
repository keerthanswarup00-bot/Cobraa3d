ALTER TABLE products ADD COLUMN storefront_details TEXT
  CHECK (storefront_details IS NULL OR json_valid(storefront_details));
