import type { NextConfig } from 'next'

export const redirects: NextConfig['redirects'] = async () => {
  const internetExplorerRedirect = {
    destination: '/ie-incompatible.html',
    has: [
      {
        type: 'header' as const,
        key: 'user-agent',
        value: '(.*Trident.*)', // all ie browsers
      },
    ],
    permanent: false,
    source: '/:path((?!ie-incompatible.html$).*)', // all pages except the incompatibility page
  }

  return [
    internetExplorerRedirect,
    { source: '/custom-orders', destination: '/custom', permanent: true },
    { source: '/refund-and-cancellation-policy', destination: '/location', permanent: false },
    { source: '/product-safety-and-care', destination: '/location', permanent: false },
    {
      source: '/3d-printing-bengaluru-hoskote',
      destination: '/location',
      permanent: true,
    },
    {
      source: '/contact',
      destination: '/location',
      permanent: true,
    },
    {
      source: '/painting-kits',
      destination: '/products',
      permanent: true,
    },
    {
      source: '/categories/:slug*',
      destination: '/products',
      permanent: true,
    },
    {
      source: '/products/kawaii-monster-charm-collection',
      destination: '/products/six-cartoon-monsters-craft-set',
      permanent: true,
    },
    {
      source: '/products/kawaii-halloween-character-set',
      destination: '/products/halloween-colouring-kit',
      permanent: true,
    },
  ]
}
