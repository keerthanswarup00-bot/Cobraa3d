ALTER TABLE products ADD COLUMN description TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN source_url TEXT;
CREATE UNIQUE INDEX products_source_url ON products(source_url) WHERE source_url IS NOT NULL;
