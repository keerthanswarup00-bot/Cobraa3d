import { API_VERSION,API_VERSION_HEADER } from '../src/api-version.ts'

export function appRequest(url:string,init?:RequestInit) {
  const headers=new Headers(init?.headers)
  headers.set(API_VERSION_HEADER,API_VERSION)
  return new Request(url,{...init,headers})
}
