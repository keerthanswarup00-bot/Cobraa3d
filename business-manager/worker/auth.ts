import { createRemoteJWKSet, jwtVerify } from 'jose'
import { z } from 'zod'
import { HttpError } from './db.ts'

export interface AccessEnv {
  PASSWORD_USERS?: string
  AUTH_MODE?: string
  ACCESS_TEAM_DOMAIN?: string
  ACCESS_AUD?: string
  ADMIN_EMAILS?: string
  EDITOR_EMAILS?: string
}
export type Actor = {email: string; role: 'admin' | 'editor'}
const keys = new Map<string, ReturnType<typeof createRemoteJWKSet>>()
const includes = (list: string | undefined, email: string) =>
  list?.split(',').some(value => value.trim().toLowerCase() === email)

const passwordUsers = z.array(z.object({
  username: z.string().max(64).regex(/^[a-zA-Z0-9_.-]+(?: [a-zA-Z0-9_.-]+)*$/),
  password: z.string().min(24).max(256),
  role: z.enum(['admin','editor']),
})).min(1).max(25).refine(users=>
  users.some(user=>user.role==='admin')&&new Set(users.map(user=>user.username)).size===users.length,
)

export const passwordChallenge = 'Basic realm="Cobraa3D Business Manager", charset="UTF-8"'

async function authenticatePassword(request:Request, secret:string|undefined):Promise<Actor> {
  let users: z.infer<typeof passwordUsers>
  try {
    users = passwordUsers.parse(JSON.parse(secret ?? 'null'))
  } catch {
    throw new HttpError(503,'Username and password sign-in is unavailable.')
  }
  const authorization=request.headers.get('Authorization') ?? ''
  if (new URL(request.url).protocol!=='https:' || authorization.length>1800)
    throw new HttpError(401,'Enter your username and password.')
  const match=/^Basic ([A-Za-z0-9+/]+={0,2})$/i.exec(authorization)
  let credentials=''
  try {
    if (match) credentials=new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(atob(match[1]),char=>char.charCodeAt(0)))
  } catch {
    throw new HttpError(401,'Enter your username and password.')
  }
  const split=credentials.indexOf(':')
  const user=split>0?users.find(item=>item.username===credentials.slice(0,split)):undefined
  const encoder=new TextEncoder()
  const [actual,expected]=await Promise.all([
    crypto.subtle.digest('SHA-256',encoder.encode(credentials.slice(split+1))),
    crypto.subtle.digest('SHA-256',encoder.encode(user?.password ?? '')),
  ])
  const left=new Uint8Array(actual),right=new Uint8Array(expected)
  let difference=0
  for(let i=0;i<left.length;i++) difference|=left[i]^right[i]
  if(!user||difference!==0) throw new HttpError(401,'Enter your username and password.')
  return {email:user.username.replaceAll(' ','+')+'@password.cobraa3d.com',role:user.role}
}

export async function authenticate(request: Request, env: AccessEnv): Promise<Actor> {
  if (env.AUTH_MODE==='password') return authenticatePassword(request,env.PASSWORD_USERS)
  const team = env.ACCESS_TEAM_DOMAIN
  const token = request.headers.get('Cf-Access-Jwt-Assertion')
  if (!team || !/^[a-z0-9-]+\.cloudflareaccess\.com$/i.test(team) || !env.ACCESS_AUD || !token) {
    throw new HttpError(401, 'Cloudflare Access sign-in is required.')
  }
  const issuer = 'https://' + team
  let jwks = keys.get(issuer)
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL('/cdn-cgi/access/certs', issuer))
    keys.set(issuer, jwks)
  }
  let email: string
  try {
    const {payload} = await jwtVerify(token, jwks, {
      issuer, audience: env.ACCESS_AUD, algorithms: ['RS256'], requiredClaims: ['exp', 'sub', 'email'],
    })
    if (typeof payload.email !== 'string' || !payload.email) throw new Error('Missing email')
    email = payload.email.trim().toLowerCase()
  } catch {
    throw new HttpError(401, 'Your Cloudflare Access session could not be verified.')
  }
  if (includes(env.ADMIN_EMAILS, email)) return {email, role: 'admin'}
  if (includes(env.EDITOR_EMAILS, email)) return {email, role: 'editor'}
  throw new HttpError(403, 'This account does not have a business manager role.')
}
