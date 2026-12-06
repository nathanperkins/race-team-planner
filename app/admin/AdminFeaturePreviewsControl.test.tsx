import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { ADMIN_PREVIEW_STORAGE_KEY } from '@/lib/admin-preview'
import AdminFeaturePreviewsControl from './AdminFeaturePreviewsControl'

describe('AdminFeaturePreviewsControl', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  it('defaults both preview toggles to OFF and hides quick links and cutoff inputs', () => {
    render(<AdminFeaturePreviewsControl />)

    const hofSwitch = screen.getByRole('switch', {
      name: /show hall of fame and trophy room in sidebar/i,
    })
    const dentistrySwitch = screen.getByRole('switch', {
      name: /show dentistry awards preview/i,
    })

    expect(hofSwitch).toHaveAttribute('aria-checked', 'false')
    expect(dentistrySwitch).toHaveAttribute('aria-checked', 'false')
    expect(screen.queryByRole('link', { name: /open hall of fame/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /open trophy room/i })).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/gold dentistry cutoff/i)).not.toBeInTheDocument()
    expect(
      screen.getByText(/Active cutoffs: Gold < 1x\/hr · Silver < 3x\/hr · Bronze < 5x\/hr/i)
    ).toBeInTheDocument()
  })

  it('toggles Hall of Fame & Trophy Room on and reveals quick links', async () => {
    const user = userEvent.setup()
    render(<AdminFeaturePreviewsControl />)

    const hofSwitch = screen.getByRole('switch', {
      name: /show hall of fame and trophy room in sidebar/i,
    })
    await user.click(hofSwitch)

    expect(hofSwitch).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('link', { name: /open hall of fame/i })).toHaveAttribute(
      'href',
      '/hall-of-fame'
    )
    expect(screen.getByRole('link', { name: /open trophy room/i })).toHaveAttribute(
      'href',
      '/trophy-room'
    )

    const saved = JSON.parse(window.localStorage.getItem(ADMIN_PREVIEW_STORAGE_KEY) || '{}')
    expect(saved.showHallOfFameAndTrophyRoom).toBe(true)
  })

  it('toggles Dentistry Awards Preview on, edits cutoffs with validation, and resets to 1/3/5', async () => {
    const user = userEvent.setup()
    render(<AdminFeaturePreviewsControl />)

    const dentistrySwitch = screen.getByRole('switch', {
      name: /show dentistry awards preview/i,
    })
    await user.click(dentistrySwitch)
    expect(dentistrySwitch).toHaveAttribute('aria-checked', 'true')

    const goldInput = screen.getByLabelText(/gold dentistry cutoff/i)
    fireEvent.change(goldInput, { target: { value: '1.5' } })

    expect(
      screen.getByText(/Active cutoffs: Gold < 1\.5x\/hr · Silver < 3x\/hr · Bronze < 5x\/hr/i)
    ).toBeInTheDocument()

    // Invalid ordering shows alert and retains 1.5
    fireEvent.change(goldInput, { target: { value: '4' } })
    expect(screen.getByRole('alert')).toHaveTextContent(/Gold < Silver < Bronze/i)
    expect(
      screen.getByText(/Active cutoffs: Gold < 1\.5x\/hr · Silver < 3x\/hr · Bronze < 5x\/hr/i)
    ).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /reset \(1x \/ 3x \/ 5x\)/i }))
    expect(
      screen.getByText(/Active cutoffs: Gold < 1x\/hr · Silver < 3x\/hr · Bronze < 5x\/hr/i)
    ).toBeInTheDocument()
  })
})
