import React from 'react'
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { appVersion } from '@/lib/version'
import LoginPage from './page'

vi.mock('next/navigation', () => ({
  redirect: vi.fn(),
}))

vi.mock('next/image', async () => {
  const { MockNextImage } = await import('@/lib/test-helpers/next-mocks')
  return { default: MockNextImage }
})

vi.mock('@/lib/auth', () => ({
  auth: vi.fn().mockResolvedValue(null),
}))

vi.mock('./DiscordLoginForm', () => ({
  default: () => <div data-testid="discord-login-form" />,
}))

vi.mock('./MockLoginForm', () => ({
  default: () => <div data-testid="mock-login-form" />,
}))

describe('LoginPage', () => {
  it('displays the app version inside the copyright footer', async () => {
    const jsx = await LoginPage()
    render(jsx)

    const footer = screen.getByRole('contentinfo')
    expect(footer).toHaveTextContent(`Nathan Perkins & Steven Case. All rights reserved.`)
    expect(footer).toHaveTextContent(`v${appVersion}`)
  })
})
