import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi } from 'vitest'
import CarClassSelector from './CarClassSelector'
import type { SyncedCarClassOption } from './customEventSchema'

const SAMPLE_CAR_CLASSES: SyncedCarClassOption[] = [
  { id: 'cc-gt3', name: 'GT3 Class', shortName: 'GT3', externalId: 4011 },
  { id: 'cc-gtp', name: 'IMSA GTP', shortName: 'GTP', externalId: 4029 },
  { id: 'cc-lmp2', name: 'LMP2', shortName: 'LMP2', externalId: 2523 },
]

describe('CarClassSelector', () => {
  it('renders the helper hint and a search input without a name attribute', () => {
    render(<CarClassSelector availableCarClasses={SAMPLE_CAR_CLASSES} />)

    const input = screen.getByRole('combobox')
    expect(input).not.toHaveAttribute('name')
    expect(
      screen.getByText(
        /Select synced iRacing classes when available so merging into an official event later matches automatically/i
      )
    ).toBeInTheDocument()
  })

  it('filters synced classes by shortName or full name and renders sorted hidden carClassIds', async () => {
    const user = userEvent.setup()
    const { container } = render(<CarClassSelector availableCarClasses={SAMPLE_CAR_CLASSES} />)

    const input = screen.getByRole('combobox')
    await user.click(input)

    // Filter by full name ('IMSA') -> should match GTP
    await user.type(input, 'imsa')
    expect(screen.getByRole('option', { name: /GTP/i })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /GT3/i })).not.toBeInTheDocument()

    await user.click(screen.getByRole('option', { name: /GTP/i }))

    // Query cleared and chip rendered with full name tooltip
    expect(input).toHaveValue('')
    const gtpChip = screen.getByText('GTP').closest('span[title]')
    expect(gtpChip).toHaveAttribute('title', 'IMSA GTP')

    // Now select GT3 (sorts before cc-gtp)
    await user.type(input, 'gt3')
    await user.click(screen.getByRole('option', { name: /GT3/i }))

    // Already selected synced IDs are excluded from dropdown
    expect(screen.queryByRole('option', { name: /GT3/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /GTP/i })).not.toBeInTheDocument()

    // Hidden carClassIds inputs are sorted lexicographically
    const hiddenIds = Array.from(
      container.querySelectorAll<HTMLInputElement>('input[type="hidden"][name="carClassIds"]')
    ).map((el) => el.value)
    expect(hiddenIds).toEqual(['cc-gt3', 'cc-gtp'])

    // Remove GTP chip
    await user.click(screen.getByRole('button', { name: 'Remove GTP' }))
    const remainingIds = Array.from(
      container.querySelectorAll<HTMLInputElement>('input[type="hidden"][name="carClassIds"]')
    ).map((el) => el.value)
    expect(remainingIds).toEqual(['cc-gt3'])
  })

  it('adds custom fallback classes via footer option, Enter key, and comma-separated input', async () => {
    const user = userEvent.setup()
    const { container } = render(<CarClassSelector availableCarClasses={SAMPLE_CAR_CLASSES} />)

    const input = screen.getByRole('combobox')
    await user.type(input, 'Custom GT')

    const addOption = screen.getByRole('option', { name: /Add "Custom GT" as custom class/i })
    await user.click(addOption)

    expect(screen.getByText('Custom GT')).toBeInTheDocument()
    expect(screen.getByText('Custom')).toBeInTheDocument()

    // Typing an already-selected class hides the custom add footer option
    await user.type(input, 'custom gt')
    expect(screen.queryByRole('option', { name: /Add "custom gt" as custom class/i })).toBeNull()

    // Comma-split custom entry on Enter
    await user.clear(input)
    await user.type(input, 'Class A, Class B{Enter}')

    const hiddenCustom = container.querySelector<HTMLInputElement>(
      'input[type="hidden"][name="carClasses"]'
    )
    expect(hiddenCustom?.value).toBe('Custom GT, Class A, Class B')
  })

  it('supports keyboard navigation with ArrowDown, Enter, and Escape', async () => {
    const onDropdownOpenChange = vi.fn()
    const user = userEvent.setup()
    const { container } = render(
      <CarClassSelector
        availableCarClasses={SAMPLE_CAR_CLASSES}
        onDropdownOpenChange={onDropdownOpenChange}
      />
    )

    const input = screen.getByRole('combobox')
    await user.click(input)
    expect(screen.getByRole('listbox')).toBeInTheDocument()

    await user.keyboard('{ArrowDown}{Enter}')
    const hiddenIds = Array.from(
      container.querySelectorAll<HTMLInputElement>('input[type="hidden"][name="carClassIds"]')
    ).map((el) => el.value)
    expect(hiddenIds).toEqual(['cc-gt3'])

    await user.keyboard('{Escape}')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    expect(onDropdownOpenChange).toHaveBeenLastCalledWith(false)
  })

  it('initializes edit-mode chips properly for synced vs negative externalId placeholders', async () => {
    const user = userEvent.setup()
    const { container } = render(
      <CarClassSelector
        availableCarClasses={SAMPLE_CAR_CLASSES}
        initialCarClasses={[
          { id: 'cc-gt3', name: 'GT3 Class', shortName: 'GT3', externalId: 4011 },
          { id: 'cc-legacy', name: 'GTP', shortName: 'GTP', externalId: -1 },
          { id: 'cc-lmp2', shortName: 'LMP2' }, // no externalId, matches availableCarClasses
        ]}
      />
    )

    const hiddenIds = Array.from(
      container.querySelectorAll<HTMLInputElement>('input[type="hidden"][name="carClassIds"]')
    ).map((el) => el.value)
    expect(hiddenIds).toEqual(['cc-gt3', 'cc-lmp2'])

    const hiddenCustom = container.querySelector<HTMLInputElement>(
      'input[type="hidden"][name="carClasses"]'
    )
    expect(hiddenCustom?.value).toBe('GTP')
    expect(screen.getAllByText('Custom')).toHaveLength(1)

    // Selecting the synced GTP option replaces the legacy custom GTP chip cleanly
    const input = screen.getByRole('combobox')
    await user.type(input, 'GTP')
    await user.click(screen.getByRole('option', { name: /GTP/i }))

    const updatedIds = Array.from(
      container.querySelectorAll<HTMLInputElement>('input[type="hidden"][name="carClassIds"]')
    ).map((el) => el.value)
    expect(updatedIds).toEqual(['cc-gt3', 'cc-gtp', 'cc-lmp2'])
    expect(hiddenCustom?.value).toBe('')
  })

  it('matches exact synced classes on Enter and supports mixed synced + custom comma-separated entry', async () => {
    const user = userEvent.setup()
    const { container } = render(<CarClassSelector availableCarClasses={SAMPLE_CAR_CLASSES} />)

    const input = screen.getByRole('combobox')
    await user.type(input, 'gt3, Spec Custom{Enter}')

    const hiddenIds = Array.from(
      container.querySelectorAll<HTMLInputElement>('input[type="hidden"][name="carClassIds"]')
    ).map((el) => el.value)
    expect(hiddenIds).toEqual(['cc-gt3'])

    const hiddenCustom = container.querySelector<HTMLInputElement>(
      'input[type="hidden"][name="carClasses"]'
    )
    expect(hiddenCustom?.value).toBe('Spec Custom')
  })

  it('commits both synced and custom tokens on mixed query footer click and ArrowDown+Enter', async () => {
    const user = userEvent.setup()
    const { container } = render(<CarClassSelector availableCarClasses={SAMPLE_CAR_CLASSES} />)

    const input = screen.getByRole('combobox')
    await user.type(input, 'gt3, Spec Custom')

    const footerOption = screen.getByRole('option', {
      name: /Select GT3 and add "Spec Custom" as custom class/i,
    })
    await user.click(footerOption)

    let hiddenIds = Array.from(
      container.querySelectorAll<HTMLInputElement>('input[type="hidden"][name="carClassIds"]')
    ).map((el) => el.value)
    expect(hiddenIds).toEqual(['cc-gt3'])

    const hiddenCustom = container.querySelector<HTMLInputElement>(
      'input[type="hidden"][name="carClasses"]'
    )
    expect(hiddenCustom?.value).toBe('Spec Custom')

    // Now test ArrowDown + Enter on another mixed query
    await user.type(input, 'gtp, Club Cup')
    expect(
      screen.getByRole('option', {
        name: /Select GTP and add "Club Cup" as custom class/i,
      })
    ).toBeInTheDocument()
    await user.keyboard('{ArrowDown}{Enter}')

    hiddenIds = Array.from(
      container.querySelectorAll<HTMLInputElement>('input[type="hidden"][name="carClassIds"]')
    ).map((el) => el.value)
    expect(hiddenIds).toEqual(['cc-gt3', 'cc-gtp'])
    expect(hiddenCustom?.value).toBe('Spec Custom, Club Cup')
  })

  it('replaces legacy custom chips matching either shortName or full name when selecting a synced class', async () => {
    const user = userEvent.setup()
    const { container } = render(
      <CarClassSelector
        availableCarClasses={SAMPLE_CAR_CLASSES}
        initialCarClasses={[
          { id: 'cc-legacy-full', name: 'IMSA GTP', shortName: 'IMSA GTP', externalId: -1 },
          { id: 'cc-legacy-gt3', name: 'GT3 Class', shortName: 'GT3 Class', externalId: -2 },
        ]}
      />
    )

    const hiddenCustom = container.querySelector<HTMLInputElement>(
      'input[type="hidden"][name="carClasses"]'
    )
    expect(hiddenCustom?.value).toBe('IMSA GTP, GT3 Class')

    // Click synced GTP option -> should remove custom chip matching option.name ('IMSA GTP')
    const input = screen.getByRole('combobox')
    await user.type(input, 'GTP')
    await user.click(screen.getByRole('option', { name: /GTP/i }))

    expect(hiddenCustom?.value).toBe('GT3 Class')

    // Commit synced GT3 via Enter -> should remove custom chip matching option.name ('GT3 Class')
    await user.type(input, 'gt3{Enter}')

    const hiddenIds = Array.from(
      container.querySelectorAll<HTMLInputElement>('input[type="hidden"][name="carClassIds"]')
    ).map((el) => el.value)
    expect(hiddenIds).toEqual(['cc-gt3', 'cc-gtp'])
    expect(hiddenCustom?.value).toBe('')
  })

  it('shows max-limit banner, hides non-replacing options, and still allows replacing legacy custom chips at 30 classes', async () => {
    const user = userEvent.setup()
    const manyAvailable: SyncedCarClassOption[] = Array.from({ length: 32 }, (_, i) => ({
      id: `cc-${String(i + 1).padStart(2, '0')}`,
      name: `Class Full ${i + 1}`,
      shortName: `C${i + 1}`,
      externalId: 1000 + i,
    }))

    // 29 synced + 1 legacy custom chip whose name matches Class Full 30 (cc-30)
    const initialCarClasses = [
      ...manyAvailable.slice(0, 29),
      { id: 'cc-legacy-30', name: 'Class Full 30', shortName: 'Class Full 30', externalId: -1 },
    ]

    const { container } = render(
      <CarClassSelector availableCarClasses={manyAvailable} initialCarClasses={initialCarClasses} />
    )

    const input = screen.getByRole('combobox')
    await user.click(input)

    // Max-limit banner is visible even though unselected synced options exist
    expect(screen.getByText('Maximum of 30 car classes selected.')).toBeInTheDocument()

    // Non-replacing options (C31, C32) are hidden; replacing option (C30) is shown
    expect(screen.getByRole('option', { name: /C30/i })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /C31/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /C32/i })).not.toBeInTheDocument()

    // Selecting C30 replaces the legacy custom chip and keeps total at 30
    await user.click(screen.getByRole('option', { name: /C30/i }))

    const hiddenIds = Array.from(
      container.querySelectorAll<HTMLInputElement>('input[type="hidden"][name="carClassIds"]')
    ).map((el) => el.value)
    expect(hiddenIds).toHaveLength(30)
    expect(hiddenIds).toContain('cc-30')

    const hiddenCustom = container.querySelector<HTMLInputElement>(
      'input[type="hidden"][name="carClasses"]'
    )
    expect(hiddenCustom?.value).toBe('')

    // Now no replacing options remain, only the limit banner
    expect(screen.queryAllByRole('option')).toHaveLength(0)
    expect(screen.getByText('Maximum of 30 car classes selected.')).toBeInTheDocument()
  })

  it('sets aria-controls only while open and resets activeIndex on closed-to-open transition', async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    const { rerender } = render(
      <CarClassSelector
        availableCarClasses={SAMPLE_CAR_CLASSES}
        isDropdownOpen={false}
        onDropdownOpenChange={onOpenChange}
      />
    )

    const input = screen.getByRole('combobox')
    expect(input).not.toHaveAttribute('aria-controls')

    // Open externally
    rerender(
      <CarClassSelector
        availableCarClasses={SAMPLE_CAR_CLASSES}
        isDropdownOpen={true}
        onDropdownOpenChange={onOpenChange}
      />
    )
    const listbox = screen.getByRole('listbox')
    expect(input).toHaveAttribute('aria-controls', listbox.id)

    // Highlight first option with ArrowDown
    await user.click(input)
    await user.keyboard('{ArrowDown}')
    expect(input).toHaveAttribute('aria-activedescendant', `${listbox.id}-opt-cc-gt3`)

    // Parent closes dropdown externally without calling setOpen(false)
    rerender(
      <CarClassSelector
        availableCarClasses={SAMPLE_CAR_CLASSES}
        isDropdownOpen={false}
        onDropdownOpenChange={onOpenChange}
      />
    )
    expect(input).not.toHaveAttribute('aria-controls')

    // Clicking input triggers setOpen(true) on closed -> open transition and resets activeIndex
    await user.click(input)
    rerender(
      <CarClassSelector
        availableCarClasses={SAMPLE_CAR_CLASSES}
        isDropdownOpen={true}
        onDropdownOpenChange={onOpenChange}
      />
    )
    expect(input).not.toHaveAttribute('aria-activedescendant')
  })
})
