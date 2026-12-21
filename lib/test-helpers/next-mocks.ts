import React, { type AnchorHTMLAttributes, type ImgHTMLAttributes } from 'react'
import type { ReadonlyURLSearchParams, useRouter } from 'next/navigation'
import { vi } from 'vitest'

export type AppRouter = ReturnType<typeof useRouter>

export interface LinkHrefObject {
  pathname?: string | null
  query?: Record<string, string | number | boolean | null | undefined>
  hash?: string | null
}

export interface MockNextLinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> {
  href: string | LinkHrefObject
  prefetch?: boolean | 'auto' | null
  replace?: boolean
  scroll?: boolean
  shallow?: boolean
  passHref?: boolean
  legacyBehavior?: boolean
  locale?: string | false
}

const NEXT_LINK_ONLY_PROPS = new Set([
  'prefetch',
  'replace',
  'scroll',
  'shallow',
  'passHref',
  'legacyBehavior',
  'locale',
])

function resolveLinkHref(href: MockNextLinkProps['href']): string {
  if (typeof href === 'string') return href
  const pathname = href.pathname ?? ''
  const queryEntries = href.query
    ? Object.entries(href.query).flatMap(([key, val]) =>
        val == null ? [] : [[key, String(val)] as [string, string]]
      )
    : []
  const search = queryEntries.length > 0 ? `?${new URLSearchParams(queryEntries).toString()}` : ''
  const hash = href.hash ? (href.hash.startsWith('#') ? href.hash : `#${href.hash}`) : ''
  return `${pathname}${search}${hash}`
}

function stripProps(
  props: Record<string, unknown>,
  ignoredKeys: ReadonlySet<string>
): Record<string, unknown> {
  return Object.fromEntries(Object.entries(props).filter(([key]) => !ignoredKeys.has(key)))
}

export function MockNextLink({ href, children, ...rest }: MockNextLinkProps) {
  const anchorProps = stripProps(rest, NEXT_LINK_ONLY_PROPS)
  return React.createElement('a', { ...anchorProps, href: resolveLinkHref(href) }, children)
}

export interface MockNextImageProps extends Omit<
  ImgHTMLAttributes<HTMLImageElement>,
  'src' | 'alt'
> {
  src: string | { src: string }
  alt: string
  fill?: boolean
  priority?: boolean
  unoptimized?: boolean
  quality?: number | string
  placeholder?: string
  blurDataURL?: string
}

const NEXT_IMAGE_ONLY_PROPS = new Set([
  'fill',
  'priority',
  'unoptimized',
  'quality',
  'placeholder',
  'blurDataURL',
])

export function MockNextImage({ src, alt, ...rest }: MockNextImageProps) {
  const imgProps = stripProps(rest, NEXT_IMAGE_ONLY_PROPS)
  const resolvedSrc = typeof src === 'string' ? src : src.src
  return React.createElement('img', { ...imgProps, src: resolvedSrc, alt })
}

export function makeRouter(overrides: Partial<AppRouter> = {}): AppRouter {
  return {
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
    push: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
    bfcacheId: 'test-bfcache-id',
    ...overrides,
  }
}

class MockReadonlyURLSearchParams extends URLSearchParams {
  override append(): void {
    throw new Error('Method unavailable on `ReadonlyURLSearchParams`.')
  }

  override delete(): void {
    throw new Error('Method unavailable on `ReadonlyURLSearchParams`.')
  }

  override set(): void {
    throw new Error('Method unavailable on `ReadonlyURLSearchParams`.')
  }

  override sort(): void {
    throw new Error('Method unavailable on `ReadonlyURLSearchParams`.')
  }
}

export function makeSearchParams(
  init?: ConstructorParameters<typeof URLSearchParams>[0]
): ReadonlyURLSearchParams {
  return new MockReadonlyURLSearchParams(init)
}
