import config from '@payload-config'
import { unstable_cache } from 'next/cache'
import { getPayload } from 'payload'

export const getStorefrontOffers = unstable_cache(async () => {
  const payload = await getPayload({ config })
  const { docs } = await payload.find({
    collection: 'offers',
    where: { active: { equals: true } },
    sort: '-updatedAt,id',
    pagination: false,
    depth: 0,
    select: { active: true, startsAt: true, endsAt: true, applicableProducts: true, title: true, discountText: true },
  })
  return docs
}, ['storefront-offers'], { tags: ['site-content'], revalidate: 60 })
