import { test } from 'node:test'
import assert from 'node:assert/strict'
import { localDatabase } from '../scripts/sqlite.ts'
import { all,sql } from '../worker/db.ts'
import { backupJSON } from '../worker/exports.ts'
import { beginRestore,finishRestore,restoreChunk } from '../worker/restore-upload.ts'
import { scheduledBackup,type BackupBucket } from '../worker/backup-storage.ts'
import { attachReceipt,downloadReceipt } from '../worker/ledger.ts'

function memoryBucket() {
  const objects=new Map<string,string|Uint8Array>()
  const bucket:BackupBucket={
    async put(key,value) { objects.set(key,value) },
    async get(key) {
      const value=objects.get(key)
      return value===undefined?null:{body:new Response(value).body!}
    },
    async head(key) { return objects.has(key)?{}:null },
    async list({prefix}) { return {truncated:false,objects:[...objects.keys()].filter(key=>key.startsWith(prefix)).map(key=>({key}))} },
    async delete(keys) { for(const key of keys) objects.delete(key) },
  }
  return {bucket,objects}
}

const actor='admin@example.invalid'

test('chunked restore preserves Sheets dashboard history and receipt references with atomic rollback',async()=>{
  const source=localDatabase()
  const target=localDatabase()
  const {bucket}=memoryBucket()
  const expense=crypto.randomUUID()
  const dashboard=Array.from({length:920},(_,row)=>({row,value:'µ'.repeat(3000)}))
  await source.batch([
    sql(source,"INSERT INTO expenses(id,category,amount_paise,incurred_on) VALUES (?,'Supplies',15000,'2026-11-27')",expense),
    ...dashboard.map((row,index)=>sql(source,'INSERT INTO sheet_dashboard_imports(id,imported_at,summary) VALUES (?,?,?)',String(index),'2026-11-27',JSON.stringify(row))),
  ])
  const file='%PDF-1.4\nReceipt text'
  const receipt=await attachReceipt(source,expense,{name:'receipt.pdf',mime:'application/pdf',content:btoa(file)},actor)
  const data=await backupJSON(source,bucket)
  assert.ok(new TextEncoder().encode(data).length>5_000_000)
  assert.equal(await (await downloadReceipt(source,receipt.id,bucket)).text(),file)
  assert.ok(!data.includes(btoa(file)))
  async function upload(content:string) {
    const {id}=await beginRestore(target,actor)
    const chunks=Math.ceil(content.length/48_000)
    for(let sequence=0;sequence<chunks;sequence++){
      const part={sequence,content:content.slice(sequence*48_000,(sequence+1)*48_000)}
      await restoreChunk(target,id,actor,part)
      if(sequence===0) await restoreChunk(target,id,actor,part)
    }
    return {id,chunks}
  }
  const clean=await upload(data)
  await finishRestore(target,clean.id,actor,{chunks:clean.chunks},bucket)
  assert.equal((await all(target,'SELECT count(*) AS n FROM sheet_dashboard_imports'))[0].n,dashboard.length)
  assert.equal((await all(target,'SELECT sum(amount_paise) AS n FROM expenses'))[0].n,15000)
  assert.equal(await (await downloadReceipt(target,receipt.id,bucket)).text(),file)

  const invalid=JSON.parse(data)
  invalid.tables.expenses[0].amount_paise=25000
  invalid.tables.expense_receipts[0].expense_id=crypto.randomUUID()
  const corrupt=await upload(JSON.stringify(invalid))
  await assert.rejects(finishRestore(target,corrupt.id,actor,{chunks:corrupt.chunks},bucket),/FOREIGN KEY/)
  assert.equal((await all(target,'SELECT sum(amount_paise) AS n FROM expenses'))[0].n,15000)
  assert.equal(await (await downloadReceipt(target,receipt.id,bucket)).text(),file)

  const interrupted=await beginRestore(target,actor)
  await restoreChunk(target,interrupted.id,actor,{sequence:1,content:'missing first'})
  await assert.rejects(finishRestore(target,interrupted.id,actor,{chunks:2},bucket),/incomplete/)
})

test('scheduled backups keep the latest 30 dates and leave receipt objects alone', async t=>{
  const db=localDatabase()
  const {bucket,objects}=memoryBucket()
  objects.set('receipts/sample','receipt')
  for(let i=0;i<32;i++) {
    const date=Date.UTC(2026,9,i+1)
    assert.equal(await scheduledBackup(db,bucket,date,()=>backupJSON(db,bucket)),true)
  }
  assert.equal(objects.size,31)
  assert.equal(objects.has('daily/2026-10-01.json'),false)
  assert.equal(objects.has('daily/2026-11-01.json'),true)
  t.mock.method(console,'error',()=>{})
  assert.equal(await scheduledBackup(db,undefined,Date.now(),async()=>''),false)
})
