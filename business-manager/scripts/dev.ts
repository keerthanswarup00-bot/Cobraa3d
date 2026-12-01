import { mkdirSync } from 'node:fs'
import { Readable } from 'node:stream'
import { createServer, type Plugin } from 'vite'
import { handle } from '../worker/index.ts'
import { localDatabase } from './sqlite.ts'

mkdirSync('.local',{recursive:true})
const DB = localDatabase(process.env.BUSINESS_LOCAL_DB || '.local/business.sqlite')
const localApi: Plugin = {
  name:'local-business-api',
  configureServer(server) {
    server.middlewares.use(async (req,res,next)=>{
      if (/^\/quick\/?(?:\?|$)/.test(req.url??'')) req.url='/quick.html'
      if (!req.url?.startsWith('/api/')) return next()
      const headers = new Headers()
      for (const [key,value] of Object.entries(req.headers)) {
        if (Array.isArray(value)) value.forEach(item=>headers.append(key,item))
        else if (value) headers.set(key,value)
      }
      const method = req.method || 'GET'
      const init = ['GET','HEAD'].includes(method) ? {method,headers} :
        {method,headers,body:Readable.toWeb(req) as ReadableStream,duplex:'half'}
      const url = new URL(req.url,'http://'+req.headers.host)
      const response = await handle(new Request(url,init),{DB,ASSETS:{fetch:async()=>new Response(null,{status:404})}},
        async()=>({email:'local@cobraa3d.invalid',role:'admin'}))
      res.writeHead(response.status,Object.fromEntries(response.headers))
      if (response.body) Readable.fromWeb(response.body as import('node:stream/web').ReadableStream).pipe(res)
      else res.end()
    })
  },
}
const server = await createServer({plugins:[localApi],server:{host:'127.0.0.1',port:Number(process.env.BUSINESS_LOCAL_PORT||4317),strictPort:true}})
await server.listen()
server.printUrls()
