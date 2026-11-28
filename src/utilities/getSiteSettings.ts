import type { Config } from 'src/payload-types'

import configPromise from '@payload-config'
import { type DataFromGlobalSlug, getPayload } from 'payload'
import { unstable_cache } from 'next/cache'

type Global = keyof Config['globals']

async function getGlobal<T extends Global>(slug: T, depth = 0): Promise<DataFromGlobalSlug<T>> {
  const payload = await getPayload({ config: configPromise })

  const global = await payload.findGlobal({
    slug,
    depth,
  })

  return global
}

// The previous cache entries can outlive a deployment and omit the new contact fields.
export const getCachedGlobal = <T extends Global>(slug: T, depth = 0) =>
  unstable_cache(async () => getGlobal<T>(slug, depth), ['site-settings-contact-v2', slug, String(depth)], {
    tags: ['site-settings', 'global_site-settings', 'site-content'],
  })

export const getSiteSettings = async (depth = 0) => (await getCachedGlobal('site-settings', depth)())
