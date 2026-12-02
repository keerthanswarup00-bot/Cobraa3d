import Link from 'next/link'
import type { Metadata } from 'next'
import { RichText } from '@payloadcms/richtext-lexical/react'
import { getPayload } from 'payload'
import config from '@payload-config'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Privacy', alternates: { canonical: '/privacy' } }

const text = (value: unknown): string => {
  if (!value || typeof value !== 'object') return ''
  const node = value as { text?: string; children?: unknown[] }
  return [node.text || '', ...(node.children || []).map(text)].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim()
}

export default async function PrivacyPage() {
  const payload = await getPayload({ config })
  const pages = await payload.findGlobal({ slug: 'legal-pages', depth: 0 })
  const body = pages.privacy
  return (
    <main className="legal-page">
      <Link href="/">← Home</Link>
      <h1>Privacy</h1>
      {body && text(body) ? <RichText data={body} /> : (
        <>
          <h2>Custom enquiries</h2>
          <p>When you submit a custom enquiry, Cobraa 3D receives your name, the details you enter, and any phone number or files you choose to include. The studio uses this information to review your request and follow up about it.</p>
          <p>If you choose to chat on WhatsApp, that conversation takes place on WhatsApp.</p>
        </>
      )}
      <p><Link href="/location">Contact the studio</Link></p>
    </main>
  )
}
