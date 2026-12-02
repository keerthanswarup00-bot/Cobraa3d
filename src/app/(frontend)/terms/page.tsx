import Link from 'next/link'
import type { Metadata } from 'next'
import { RichText } from '@payloadcms/richtext-lexical/react'
import { getPayload } from 'payload'
import config from '@payload-config'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Terms', alternates: { canonical: '/terms' } }

const text = (value: unknown): string => {
  if (!value || typeof value !== 'object') return ''
  const node = value as { text?: string; children?: unknown[] }
  return [node.text || '', ...(node.children || []).map(text)].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim()
}

export default async function TermsPage() {
  const payload = await getPayload({ config })
  const pages = await payload.findGlobal({ slug: 'legal-pages', depth: 0 })
  const body = pages.terms
  return (
    <main className="legal-page">
      <Link href="/">← Home</Link>
      <h1>Terms</h1>
      {body && text(body) ? <RichText data={body} /> : (
        <p>For questions about order terms, contact the studio before confirming your order.</p>
      )}
      <p><Link href="/location">Contact the studio</Link></p>
    </main>
  )
}
