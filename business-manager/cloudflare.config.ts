import { bindings, defineConfig, triggers } from 'cf/config'

const fallbackDatabase='00000000-0000-4000-8000-000000000001'
export default defineConfig(({mode})=>{
  const staging=mode==='staging'
  const passwordMode=process.env.BUSINESS_AUTH_MODE==='password'
  const databaseId=staging?process.env.BUSINESS_STAGING_D1_ID:process.env.BUSINESS_D1_ID||fallbackDatabase
  const domain=staging?process.env.BUSINESS_STAGING_DOMAIN:'business.cobraa3d.com'
  const bucket=staging?process.env.BUSINESS_STAGING_BACKUPS_BUCKET:process.env.BUSINESS_BACKUPS_BUCKET
  if(staging&&(!databaseId||!domain||domain==='business.cobraa3d.com'||
    databaseId===process.env.BUSINESS_D1_ID||(bucket&&bucket===process.env.BUSINESS_BACKUPS_BUCKET)))
    throw new Error('Staging requires a separate hostname and D1 database. Use a separate backup bucket when enabled.')
  return {
    worker: {
      name:staging?'cobraa3d-business-manager-staging':'cobraa3d-business-manager',
      entrypoint:'worker/index.ts',
      compatibilityDate:'2026-11-27',
      workersDev:false,
      previewUrls:false,
      domains:domain?[domain]:[],
      assets:{runWorkerFirst:true},
      triggers:[triggers.scheduled({schedule:'*/15 * * * *'}),triggers.scheduled({schedule:'10 19 * * *'})],
      env: {
        ...(process.env.BUSINESS_ENABLE_SHEETS==='1'?{GOOGLE_SERVICE_ACCOUNT:bindings.secret()}:{}),
        ...(bucket?{BACKUPS:bindings.r2({name:bucket})}:{}),
        DB:bindings.d1({name:staging?'cobraa3d-business-staging':'cobraa3d-business',id:databaseId!}),
        ASSETS:bindings.assets(),
        ...(passwordMode?{
          AUTH_MODE:bindings.text('password'),
          PASSWORD_USERS:bindings.secret(),
        }:{
        ACCESS_TEAM_DOMAIN:bindings.text((staging?process.env.BUSINESS_STAGING_ACCESS_TEAM_DOMAIN:process.env.BUSINESS_ACCESS_TEAM_DOMAIN)||''),
        ACCESS_AUD:bindings.text((staging?process.env.BUSINESS_STAGING_ACCESS_AUD:process.env.BUSINESS_ACCESS_AUD)||''),
        ADMIN_EMAILS:bindings.secret(),
        EDITOR_EMAILS:bindings.secret(),
        }),
      },
    },
  }
})
