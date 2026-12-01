import { readdirSync, readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import type { Database, Row, Statement, Value } from '../worker/db.ts'

class LocalStatement implements Statement {
  constructor(database: DatabaseSync, query: string, values: Value[] = []) {
    this.database = database
    this.query = query
    this.values = values
  }
  database: DatabaseSync
  query: string
  values: Value[]
  bind(...values:Value[]) { return new LocalStatement(this.database,this.query,values) }
  execute() { return this.database.prepare(this.query).all(...this.values).map(row=>({...row})) as Row[] }
  async all<T = Row>() { return {results:this.execute() as T[]} }
  async first<T = Row>() { return this.execute()[0] as T ?? null }
}

export function localDatabase(path = ':memory:'): Database {
  const database = new DatabaseSync(path)
  database.exec('PRAGMA foreign_keys=ON; CREATE TABLE IF NOT EXISTS local_migrations (name TEXT PRIMARY KEY)')
  const directory = new URL('../migrations/',import.meta.url)
  for (const file of readdirSync(directory).filter(name=>name.endsWith('.sql')).sort()) {
    if (database.prepare('SELECT 1 FROM local_migrations WHERE name=?').get(file)) continue
    database.exec('BEGIN')
    try {
      database.exec(readFileSync(new URL(file,directory),'utf8'))
      database.prepare('INSERT INTO local_migrations VALUES (?)').run(file)
      database.exec('COMMIT')
    } catch (error) { database.exec('ROLLBACK'); throw error }
  }
  return {
    prepare: query=>new LocalStatement(database,query),
    async batch(statements) {
      database.exec('BEGIN')
      try {
        const results = statements.map(statement=>({results:(statement as LocalStatement).execute()}))
        database.exec('COMMIT')
        return results
      } catch (error) {database.exec('ROLLBACK');throw error}
    },
  }
}
