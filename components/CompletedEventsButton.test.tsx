import React from 'react'
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import CompletedEventsButton from './CompletedEventsButton'

vi.mock('next/link', () => ({
  default: ({
    href,
    className,
    title,
    children,
  }: {
    href: string
    className?: string
    title?: string
    children: React.ReactNode
  }) => (
    <a href={href} className={className} title={title}>
      {children}
    </a>
  ),
}))

describe('CompletedEventsButton', () => {
  it('renders a link with generic white-label title when clubName is unset', () => {
    render(<CompletedEventsButton userId="user-42" completedCount={7} className="custom-pill" />)

    const link = screen.getByRole('link', { name: /7\s*completed/i })
    expect(link).toHaveAttribute('href', '/users/user-42/registrations?filter=completed')
    expect(link).toHaveClass('custom-pill')
    expect(link).toHaveAttribute('title', 'Qualifying team race finishes')
  })

  it('includes configured clubName in the link title when provided', () => {
    render(<CompletedEventsButton userId="user-42" completedCount={7} clubName="Apex" />)

    const link = screen.getByRole('link', { name: /7\s*completed/i })
    expect(link).toHaveAttribute('title', 'Qualifying Apex team race finishes')
  })
})
