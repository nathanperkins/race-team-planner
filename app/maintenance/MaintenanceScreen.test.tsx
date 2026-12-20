import type React from 'react'
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { TimeZoneProvider } from '@/components/TimeZoneProvider'
import MaintenanceScreen from './MaintenanceScreen'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}))

vi.mock('next/image', () => ({
  default: (props: { src: string; alt: string }) => <img src={props.src} alt={props.alt} />,
}))

vi.mock('next/link', () => ({
  default: (props: { href: string; children: React.ReactNode; className?: string }) => (
    <a href={props.href} className={props.className}>
      {props.children}
    </a>
  ),
}))

vi.mock('next-auth/react', () => ({
  signOut: vi.fn(),
}))

describe('MaintenanceScreen', () => {
  const startIso = '2026-12-06T20:00:00.000Z'
  const nowMs = Date.parse('2026-12-06T20:18:00.000Z')

  it('displays activator, start time, elapsed duration, expected duration, custom note, and Admin Sign In when logged out', () => {
    render(
      <TimeZoneProvider initialTimeZone="UTC">
        <MaintenanceScreen
          appTitle="Race Team Planner"
          signedInUserName={null}
          initialNowMs={nowMs}
          maintenance={{
            enabled: true,
            activatedByUserId: 'admin-1',
            activatedByName: 'Nathan',
            activatedAt: startIso,
            expectedDurationMinutes: 45,
            message: 'Taking a backup and verifying v1.8.0',
          }}
        />
      </TimeZoneProvider>
    )

    expect(screen.getByTestId('maintenance-activator')).toHaveTextContent('Nathan')
    expect(screen.getByTestId('maintenance-elapsed')).toHaveTextContent('18m')
    expect(screen.getByTestId('maintenance-expected')).toHaveTextContent('~45 min')
    expect(screen.getByTestId('maintenance-message')).toHaveTextContent(
      'Taking a backup and verifying v1.8.0'
    )
    expect(screen.getByRole('link', { name: /Admin Sign In/i })).toHaveAttribute('href', '/login')
  })

  it('shows Sign out and signed-in notice for other logged-in users or admins', () => {
    render(
      <TimeZoneProvider initialTimeZone="UTC">
        <MaintenanceScreen
          appTitle="Race Team Planner"
          signedInUserName="Steven"
          initialNowMs={Date.parse('2026-12-06T21:15:00.000Z')}
          maintenance={{
            enabled: true,
            activatedByUserId: 'admin-1',
            activatedByName: 'Nathan',
            activatedAt: startIso,
            expectedDurationMinutes: 30,
            message: null,
          }}
        />
      </TimeZoneProvider>
    )

    expect(screen.getByTestId('maintenance-elapsed')).toHaveTextContent('1h 15m')
    expect(screen.getByTestId('maintenance-expected')).toHaveTextContent(
      'Running past initial estimate'
    )
    expect(screen.getByRole('button', { name: /Sign out/i })).toBeInTheDocument()
    expect(screen.getByText(/Only/i)).toHaveTextContent(
      'Signed in as Steven. Only Nathan has access until maintenance ends.'
    )
  })
})
