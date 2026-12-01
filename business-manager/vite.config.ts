import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig,type Plugin } from 'vite'
import { API_VERSION } from './src/api-version.ts'

const serviceWorker:Plugin={
  name:'business-service-worker',
  apply:'build',
  generateBundle(_output,bundle) {
    if(this.environment.name!=='client') return
    const hash=createHash('sha256').update(API_VERSION)
    for(const name of Object.keys(bundle).sort()) hash.update(name)
    const quickAssets=['/quick','/quick.webmanifest','/icon-192.png','/icon-512.png','/geist.woff2']
    const entry=Object.values(bundle).find(file=>file.type==='chunk'&&file.facadeModuleId?.endsWith('/quick.html'))
    const seen=new Set<string>()
    const include=(name:string)=>{
      if(seen.has(name))return
      seen.add(name)
      const file=bundle[name]
      if(file?.type!=='chunk')return
      for(const css of file.viteMetadata?.importedCss??[])seen.add(css)
      for(const imported of file.imports)include(imported)
    }
    if(entry)include(entry.fileName)
    quickAssets.push(...Array.from(seen,name=>'/'+name))
    const source=readFileSync(new URL('./src/service-worker.js',import.meta.url),'utf8')
    this.emitFile({type:'asset',fileName:'sw.js',source:source.replace('__COBRAA_BUILD__',hash.digest('hex').slice(0,16)).replace('[] /*__QUICK_ASSETS__*/',JSON.stringify(quickAssets))})
  },
}

export default defineConfig(async () => {
  const build={rollupOptions:{input:{manager:fileURLToPath(new URL('./index.html',import.meta.url)),quick:fileURLToPath(new URL('./quick.html',import.meta.url))}}}
  if (process.env.BUSINESS_CLOUDFLARE === '1') {
    const {cloudflare} = await import('@cloudflare/vite-plugin')
    return {environments:{client:{build}},plugins:[cloudflare(),serviceWorker]}
  }
  return {environments:{client:{build}},plugins:[serviceWorker]}
})
