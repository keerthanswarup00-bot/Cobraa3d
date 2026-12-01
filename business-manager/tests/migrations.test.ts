import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync,readFileSync,readdirSync,rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { calculate,defaults } from '../src/costing.ts'
import { localDatabase } from '../scripts/sqlite.ts'
import { all } from '../worker/db.ts'

const migrations=new URL('../migrations/',import.meta.url)
const filenames=readdirSync(migrations).filter(name=>name.endsWith('.sql')).sort()
const product='6ba7b810-9dad-41d1-80b4-00c04fd430c8'
const variant='6ba7b811-9dad-41d1-80b4-00c04fd430c8'
const sale='6ba7b812-9dad-41d1-80b4-00c04fd430c8'
const receipt='6ba7b813-9dad-41d1-80b4-00c04fd430c8'
const actor='fixture@example.invalid'
const cost={filamentRate:130,grams:100,hours:2,minutes:30,quantity:2,packaging:4000,magnets:0,rods:0,lighting:0,accessories:0,
  labourHours:3,labourApplies:false,labourRate:null}
const receiptContent=btoa('%PDF-1.4\nSample expense attachment')

function seed(db:DatabaseSync,version:number) {
  if(version===1) {
    db.prepare('INSERT INTO business_settings(id,value) VALUES (1,?)').run(JSON.stringify(defaults))
    db.prepare("INSERT INTO products(id,name,sku,category,material) VALUES (?,'Wavy Lamp','LAMP-01','Lighting','PLA Basic')").run(product)
    db.prepare("INSERT INTO product_variants(id,product_id,name,retail_paise,stall_paise,wholesale_paise) VALUES (?,?,'Warm white',32000,30000,27000)").run(variant,product)
    const result=calculate(cost,defaults)
    db.prepare('INSERT INTO product_costing_versions(product_id,snapshot,unit_paise,actor) VALUES (?,?,?,?)')
      .run(product,JSON.stringify({cost,settings:defaults,result}),result.unit,actor)
  }
  if(version===2) {
    db.prepare("INSERT INTO sales(id,request_hash,total_paise) VALUES (?,'fixture',30000)").run(sale)
    db.prepare("INSERT INTO sale_items(id,sale_id,variant_id,name,quantity,price_paise,cost_paise,discount_paise) VALUES ('item',?,?,'Wavy Lamp',1,30000,13463,0)").run(sale,variant)
    db.prepare("INSERT INTO payments(id,sale_id,method,amount_paise) VALUES ('upi-fixture',?,'upi',18000),('cash-fixture',?,'cash',12000)").run(sale,sale)
    db.prepare(`INSERT INTO inventory_movements(id,variant_id,physical_delta,kind,source_id,notes,actor)
      VALUES ('opening',?,10,'adjustment','initial','Opening stock',?),('sale-stock',?,-1,'sale',?,'',?)`).run(variant,actor,variant,sale,actor)
    db.exec("INSERT INTO expenses(id,category,amount_paise,incurred_on) VALUES ('shipping','Shipping',1200,'2026-11-19')")
    db.exec("INSERT INTO customers(id,name,phone) VALUES ('customer','Fixture buyer','+919999999999')")
    db.exec("INSERT INTO pre_orders(id,customer_id,customization,delivery_on,delivery_method,notes) VALUES ('preorder','customer','White','2026-11-30','Pickup','')")
    db.prepare("INSERT INTO pre_order_items(id,order_id,variant_id,name,quantity,price_paise,cost_paise) VALUES ('preorder-item','preorder',?,'Wavy Lamp',1,30000,13463)").run(variant)
    db.exec("INSERT INTO payments(id,order_id,method,amount_paise) VALUES ('advance','preorder','cash',10000)")
  }
  if(version===3) {
    db.prepare("INSERT INTO expense_receipts(id,expense_id,name,mime,content) VALUES (?,'shipping','courier.pdf','application/pdf',?)").run(receipt,receiptContent)
    db.exec("INSERT INTO sheets_settings(id,workbook,modules,automatic,two_way) VALUES (1,'fixture-workbook','[]',1,0)")
  }
  if(version===4) db.exec(`INSERT INTO sheet_dashboard_imports(id,imported_at,summary) VALUES ('fixture-sheet','2026-11-20','{"totals":{"sales":7,"revenue":510000}}')`)
  if(version===5) db.prepare("UPDATE products SET description='Fixture catalogue description',source_url='https://example.invalid/products/wavy-lamp' WHERE id=?").run(product)
  if(version===6) db.prepare(`INSERT INTO historical_records(id,source,tab,source_row,raw,kind,month,occurred_on,description,amount_paise,
    quantity,product_id,cogs_paise,classification,status) VALUES ('archive','fixture','Sales',1,'{}','sale','2026-10','2026-10-16','Wavy Lamp',29000,1,?,12000,'operating','approved')`).run(product)
  if(version===7) db.prepare("UPDATE sales SET voided_at='2026-11-27T00:00:00.000Z',voided_by=? WHERE id=?").run(actor,sale)
  if(version===8) {
    db.prepare("UPDATE expense_receipts SET storage_key=?,content='' WHERE id=?").run('receipts/'+receipt,receipt)
    db.exec("INSERT INTO restore_jobs(id,actor) VALUES ('pending','fixture@example.invalid')")
  }
  if(version===9) db.exec("INSERT INTO system_errors(route,message,actor) VALUES ('/api/health','Fixture error','fixture@example.invalid')")
  if(version===10) db.prepare("UPDATE product_variants SET stall_paise=31000 WHERE id=?").run(variant)
  if(version===11) db.exec("INSERT INTO bulk_imports(id,kind,actor,row_count) VALUES ('fixture-import','stock','fixture@example.invalid',1)")
}

function check(db:DatabaseSync,version:number) {
  assert.equal(db.prepare('PRAGMA quick_check').get()?.quick_check,'ok')
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
  if(version>=1) assert.equal(db.prepare('SELECT sku FROM products').get()?.sku,'LAMP-01')
  if(version>=2) {
    assert.equal(db.prepare('SELECT available FROM stock').get()?.available,version>=7?10:9)
    assert.equal(db.prepare('SELECT SUM(amount_paise) AS amount FROM payments').get()?.amount,40000)
  }
  if(version>=3) assert.equal(db.prepare('SELECT paid_on FROM expenses').get()?.paid_on,'2026-11-19')
  if(version>=4) assert.match(String(db.prepare('SELECT summary FROM sheet_dashboard_imports').get()?.summary),/510000/)
  if(version>=8) assert.equal(db.prepare('SELECT storage_key FROM expense_receipts').get()?.storage_key,'receipts/'+receipt)
  if(version>=10) assert.equal(db.prepare('SELECT count(*) AS n FROM audit_changes').get()?.n,1)
  if(version>=11) assert.equal(db.prepare('SELECT row_count FROM bulk_imports').get()?.row_count,1)
}

test('every migration applies to a copy of a realistic seeded predecessor',()=>{
  const dir=mkdtempSync(join(tmpdir(),'cobraa-migration-test-'))
  let current=new DatabaseSync(':memory:')
  try {
    // The bootstrap migration must create the catalogue. Retain a sentinel
    // import in its predecessor and populate each app schema as it arrives.
    current.exec("CREATE TABLE source_fixture(note TEXT); INSERT INTO source_fixture VALUES ('Imported sample workbook')")
    for(const filename of filenames) {
      const version=Number(filename.slice(0,4))
      const path=join(dir,filename+'.db')
      current.prepare('VACUUM INTO ?').run(path)
      current.close()
      current=new DatabaseSync(path)
      current.exec('PRAGMA foreign_keys=ON; BEGIN')
      current.exec(readFileSync(new URL(filename,migrations),'utf8'))
      current.exec('COMMIT')
      if(version===8) assert.equal(current.prepare('SELECT content FROM expense_receipts').get()?.content,receiptContent)
      seed(current,version)
      check(current,version)
      assert.equal(current.prepare('SELECT note FROM source_fixture').get()?.note,'Imported sample workbook')
    }
  } finally {
    current.close()
    rmSync(dir,{recursive:true,force:true})
  }
})

test('fresh installation applies every migration exactly once and reopens safely',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'cobraa-fresh-test-'))
  try {
    const path=join(dir,'fresh.sqlite')
    const fresh=localDatabase(path)
    assert.deepEqual((await all(fresh,'SELECT name FROM local_migrations ORDER BY name')).map(row=>row.name),filenames)
    assert.deepEqual(await all(fresh,'PRAGMA foreign_key_check'),[])
    const reopened=localDatabase(path)
    assert.equal((await all(reopened,'SELECT count(*) AS n FROM local_migrations'))[0].n,filenames.length)
  } finally {
    rmSync(dir,{recursive:true,force:true})
  }
})
