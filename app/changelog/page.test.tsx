import React from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from '@testing-library/react'

const mockAuth = vi.fn()
const mockReadFileSync = vi.fn()

vi.mock('next/navigation', () => ({
  redirect: vi.fn(),
}))

vi.mock('@/lib/auth', () => ({
  auth: () => mockAuth(),
}))

vi.mock('fs', () => ({
  default: {
    readFileSync: (...args: unknown[]) => mockReadFileSync(...args),
  },
}))

vi.mock('./ChangelogContent', () => ({
  default: ({ contentHtml }: { contentHtml: string }) => (
    <div data-testid="changelog-html" data-html={contentHtml} />
  ),
}))

import ChangelogPage from './page'

describe('ChangelogPage HTML sanitization', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuth.mockResolvedValue({ user: { id: 'u1', role: 'USER' } })
  })

  it('strips dangerous links/tags while preserving heading IDs and autolink anchors', async () => {
    mockReadFileSync.mockReturnValue(
      [
        '# Changelog',
        '',
        '## Version 1.6.2 {#version-1.6.2}',
        '',
        '- [Bad link](javascript:alert(1)) and [Good link](https://example.com)',
        '',
        '<script>alert("xss")</script>',
      ].join('\n')
    )

    const jsx = await ChangelogPage()
    const { getByTestId } = render(jsx)
    const html = getByTestId('changelog-html').getAttribute('data-html') ?? ''

    expect(html).not.toContain('javascript:')
    expect(html).not.toContain('<script')
    expect(html).toContain('https://example.com')
    expect(html).toContain('id="version-1.6.2"')
    expect(html).toContain('href="#version-1.6.2"')
    expect(html).toContain('class="anchor-link"')
  })
})
