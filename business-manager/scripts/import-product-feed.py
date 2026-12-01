"""Import a Cobraa3D product feed into a migrated local Business Manager database."""
import argparse
import csv
import re
import sqlite3
import uuid
from decimal import Decimal
from pathlib import Path
from urllib.parse import urlparse


def source_url(value):
    parsed = urlparse(value)
    if parsed.scheme != 'https' or parsed.netloc not in {'cobraa3d.com', 'www.cobraa3d.com'}:
        raise ValueError(f'Unexpected feed URL: {value}')
    return value


def retail_price(value):
    if not value:
        return None
    match = re.fullmatch(r'(\d+(?:\.\d{1,2})?) INR', value)
    if not match:
        raise ValueError(f'Unexpected price: {value}')
    return int(Decimal(match[1]) * 100)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('feed', type=Path)
    parser.add_argument('--database', type=Path, default=Path('.local/business.sqlite'))
    args = parser.parse_args()
    with args.feed.open(encoding='utf-8-sig', newline='') as file:
        rows = list(csv.DictReader(file))
    source_ids = set()
    links = set()
    records = []
    for row in rows:
        source_id, title, category = (row[field].strip() for field in ('id', 'title', 'product_type'))
        link = source_url(row['link'].strip())
        if not re.fullmatch(r'[A-Za-z0-9_-]{1,100}', source_id) or not title or not category:
            raise ValueError('The feed contains an invalid ID, title or category.')
        if source_id in source_ids or link in links:
            raise ValueError('The feed contains a duplicate ID or product link.')
        source_ids.add(source_id)
        links.add(link)
        image = source_url(row['image_link'].strip()) if row['image_link'].strip() else None
        records.append((f'FEED-{source_id}', title, category, row['description'].strip(), link, image,
                        retail_price(row['price'].strip())))
    db_path = args.database.resolve()
    if not db_path.is_file():
        raise ValueError('Start Business Manager to create its local database first.')
    created = skipped = 0
    with sqlite3.connect(db_path) as db:
        db.execute('PRAGMA foreign_keys=ON')
        db.execute('BEGIN IMMEDIATE')
        for sku, title, category, description, link, image, price in records:
            if db.execute('SELECT 1 FROM products WHERE source_url=? OR sku=?', (link, sku)).fetchone():
                skipped += 1
                continue
            product_id = str(uuid.uuid4())
            db.execute(
                "INSERT INTO products(id,sku,name,category,material,image_url,description,source_url) "
                "VALUES (?,?,?,?,'',?,?,?)", (product_id, sku, title, category, image, description, link))
            db.execute(
                "INSERT INTO product_variants(id,product_id,name,retail_paise) VALUES (?,?,'Standard',?)",
                (str(uuid.uuid4()), product_id, price))
            db.execute(
                "INSERT INTO audit_log(id,actor,action,record_id) VALUES (?,'local-feed-import','product.feed.import',?)",
                (str(uuid.uuid4()), product_id))
            created += 1
    print(f'Imported {created} products, skipped {skipped} existing products.')


if __name__ == '__main__':
    main()
