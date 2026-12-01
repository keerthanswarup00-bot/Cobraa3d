import { importPKCS8, SignJWT } from 'jose'
import { z } from 'zod'

const tokenUrl='https://oauth2.googleapis.com/token'
const credentialSchema=z.object({
  client_email:z.email(),private_key:z.string().startsWith('-----BEGIN PRIVATE KEY-----'),
})
export type Cell=string|number|boolean|null
type Grid={title:string;sheetId:number;gridProperties:{rowCount:number;columnCount:number}}
export interface Workbook {
  tabs():Promise<Grid[]>
  setup(tabs:Grid[], definitions:{name:string;columns:string[];managed:boolean}[]):Promise<void>
  headers(names:string[]):Promise<Map<string,Cell[]>>
  read(name:string,columns:number):Promise<Cell[][]>
  write(tabs:Grid[],data:Map<string,Cell[][]>):Promise<void>
}
export class SheetsError extends Error {}

export async function googleWorkbook(secret:string,workbook:string,send:typeof fetch=fetch):Promise<Workbook> {
  let credentials:z.infer<typeof credentialSchema>
  let assertion:string
  try {
    credentials=credentialSchema.parse(JSON.parse(secret))
    const key=await importPKCS8(credentials.private_key,'RS256')
    assertion=await new SignJWT({scope:'https://www.googleapis.com/auth/spreadsheets'})
      .setProtectedHeader({alg:'RS256',typ:'JWT'}).setIssuer(credentials.client_email)
      .setAudience(tokenUrl).setIssuedAt().setExpirationTime('5m').sign(key)
  } catch { throw new SheetsError('The Google service-account secret is invalid.') }
  const token=await send(tokenUrl,{method:'POST',signal:AbortSignal.timeout(15000),
    body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion})})
  if (!token.ok) throw new SheetsError('Google rejected service-account authentication (HTTP '+token.status+').')
  const auth=z.object({access_token:z.string().min(1)}).safeParse(await token.json())
  if (!auth.success) throw new SheetsError('Google did not return an access token.')
  const base='https://sheets.googleapis.com/v4/spreadsheets/'+encodeURIComponent(workbook)
  async function request<T>(path:string,body?:unknown) {
    const response=await send(base+path,{
      method:body===undefined?'GET':'POST',signal:AbortSignal.timeout(15000),
      headers:{Authorization:'Bearer '+auth.data!.access_token,...(body===undefined?{}:{'Content-Type':'application/json'})},
      body:body===undefined?undefined:JSON.stringify(body),
    })
    if (!response.ok) throw new SheetsError('Google Sheets returned HTTP '+response.status+
      (response.status===403||response.status===404?'. Verify the workbook ID and share it with the service account as Editor.':'.'))
    return await response.json() as T
  }
  const cells=(row:Cell[])=>({values:row.map(value=>({
    userEnteredValue:typeof value==='number'?{numberValue:value}:typeof value==='boolean'?{boolValue:value}:value===null?{}:{stringValue:value},
  }))})
  const update=(sheetId:number,rows:Cell[][])=>({
    updateCells:{range:{sheetId,startRowIndex:0,startColumnIndex:0},rows:rows.map(cells),fields:'userEnteredValue'},
  })
  return {
    async tabs(){
      const data=await request<{sheets?:{properties:Grid}[]}>('?fields=sheets(properties(sheetId,title,gridProperties(rowCount,columnCount)))')
      return (data.sheets??[]).map(sheet=>sheet.properties)
    },
    async setup(tabs,definitions){
      const present=new Set(tabs.map(tab=>tab.title))
      const used=new Set(tabs.map(tab=>tab.sheetId))
      const requests:unknown[]=[]
      let id=1000
      for (const definition of definitions) {
        if (present.has(definition.name)) continue
        while(used.has(id)) id++
        const sheetId=id++
        requests.push({addSheet:{properties:{title:definition.name,sheetId,gridProperties:{
          rowCount:1000,columnCount:definition.columns.length,frozenRowCount:1,
        }}}})
        requests.push({updateCells:{start:{sheetId,rowIndex:0,columnIndex:0},rows:[cells(definition.columns)],fields:'userEnteredValue'}})
        if (definition.managed) requests.push({addProtectedRange:{protectedRange:{
          range:{sheetId},description:'Managed by Cobraa3D Business Manager',warningOnly:true,
        }}})
      }
      if(requests.length) await request(':batchUpdate',{requests})
    },
    async headers(names){
      if(!names.length) return new Map()
      const params=new URLSearchParams({valueRenderOption:'UNFORMATTED_VALUE'})
      for(const name of names) params.append('ranges',"'"+name.replaceAll("'","''")+"'!1:1")
      const response=await request<{valueRanges?:{values?:Cell[][]}[]}>('/values:batchGet?'+params)
      return new Map(names.map((name,index)=>[name,response.valueRanges?.[index]?.values?.[0]??[]]))
    },
    async read(name,columns){
      const last=String.fromCharCode(64+columns)
      const range="'"+name.replaceAll("'","''")+"'!A1:"+last
      const data=await request<{values?:Cell[][]}>('/values/'+encodeURIComponent(range)+'?valueRenderOption=UNFORMATTED_VALUE')
      return data.values??[]
    },
    async write(tabs,data){
      const requests:unknown[]=[]
      for(const [name,rows] of data) {
        const tab=tabs.find(item=>item.title===name)
        if(!tab) throw new SheetsError('A managed tab was removed during synchronization.')
        const width=rows[0].length
        if (rows.length>10001) throw new SheetsError(name+' exceeds the 10,000-record synchronization limit.')
        if (rows.length>tab.gridProperties.rowCount || width>tab.gridProperties.columnCount) {
          requests.push({updateSheetProperties:{properties:{sheetId:tab.sheetId,gridProperties:{
            rowCount:Math.max(rows.length,tab.gridProperties.rowCount),columnCount:Math.max(width,tab.gridProperties.columnCount),
          }},fields:'gridProperties.rowCount,gridProperties.columnCount'}})
        }
        const patch=update(tab.sheetId,rows)
        requests.push({...patch,updateCells:{...patch.updateCells,range:{...patch.updateCells.range,endColumnIndex:width}}})
      }
      const payload={requests}
      if (new TextEncoder().encode(JSON.stringify(payload)).length>8_000_000)
        throw new SheetsError('The workbook update exceeds 8 MB. Disable some modules or archive old records.')
      if(requests.length) await request(':batchUpdate',payload)
    },
  }
}
