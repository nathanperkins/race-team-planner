import React from 'react'
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import CompletedEventsButton from './CompletedEventsButton'

vi.mock('next/link', () => ({
  default: ({
    href,
    className,
    children,
  }: {
    href: string
    className?: string
    children: React.ReactNode
  }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}))

describe('CompletedEventsButton', () => {
  it('renders a link to the user completed registrations view with the completed count', () => {
    render(<CompletedEventsButton userId="user-42" completedCount={7} className="custom-pill" />)

    const link = screen.getByRole('link', { name: /7\s*completed/i })
    expect(link).toHaveAttribute('href', '/users/user-42/registrations?filter=completed')
    expect(link).toHaveClass('custom-pill')
  })
})
