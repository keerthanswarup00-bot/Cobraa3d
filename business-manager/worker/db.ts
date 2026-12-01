export type Value = string | number | null
export type Row = Record<string, Value>
export interface Statement {
  bind(...values: Value[]): Statement
  all<T = Row>(): Promise<{results: T[]}>
  first<T = Row>(): Promise<T | null>
}
export interface Database {
  prepare(sql: string): Statement
  batch(statements: Statement[]): Promise<{results: Row[]}[]>
}
export const sql = (db: Database, query: string, ...values: Value[]) => db.prepare(query).bind(...values)
export const all = async <T = Row>(db: Database, query: string, ...values: Value[]) =>
  (await sql(db, query, ...values).all<T>()).results
export const audit = (db: Database, actor: string, action: string, id: string) =>
  sql(db, 'INSERT INTO audit_log(id,actor,action,record_id) VALUES (?,?,?,?)', crypto.randomUUID(), actor, action, id)

export class HttpError extends Error {
  constructor(publicStatus: number, message: string) {
    super(message)
    this.status = publicStatus
  }
  status: number
}
