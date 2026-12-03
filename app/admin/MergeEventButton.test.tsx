import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import MergeEventButton from './MergeEventButton'
import type { MergeEventSuccessResult } from './mergeEventActions'

const mockRefresh = vi.fn()
vi.mock('next/navigation', () => ({
  useRouter: () => ({
    refresh: mockRefresh,
  }),
}))

const sampleResult: MergeEventSuccessResult = {
  success: true,
  targetEventId: 'evt-synced-1',
  targetEventName: 'iRacing Daytona 24',
  movedRegistrations: 3,
  deduplicatedRegistrations: 0,
  deletedOrphanClasses: 1,
  discordRefreshed: true,
}

vi.mock('./MergeEventModal', () => ({
  default: ({
    sourceEventId,
    sourceEventName,
    onClose,
    onMerged,
  }: {
    sourceEventId: string
    sourceEventName: string
    onClose: () => void
    onMerged: (result: MergeEventSuccessResult) => void
  }) => (
    <div data-testid="mock-merge-modal">
      <span>
        {sourceEventId}:{sourceEventName}
      </span>
      <button type="button" onClick={onClose}>
        Close Modal
      </button>
      <button type="button" onClick={() => onMerged(sampleResult)}>
        Complete Merge
      </button>
    </div>
  ),
}))

describe('MergeEventButton', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('opens and closes MergeEventModal on click', () => {
    render(<MergeEventButton event={{ id: 'evt-1', name: 'Manual Daytona' }} />)

    expect(screen.queryByTestId('mock-merge-modal')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /merge/i }))
    expect(screen.getByTestId('mock-merge-modal')).toHaveTextContent('evt-1:Manual Daytona')

    fireEvent.click(screen.getByRole('button', { name: 'Close Modal' }))
    expect(screen.queryByTestId('mock-merge-modal')).not.toBeInTheDocument()
  })

  it('calls custom onMerged callback and closes modal without calling router.refresh', () => {
    const onMerged = vi.fn()
    render(<MergeEventButton event={{ id: 'evt-1', name: 'Manual Daytona' }} onMerged={onMerged} />)

    fireEvent.click(screen.getByRole('button', { name: /merge/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Complete Merge' }))

    expect(onMerged).toHaveBeenCalledWith(sampleResult)
    expect(mockRefresh).not.toHaveBeenCalled()
    expect(screen.queryByTestId('mock-merge-modal')).not.toBeInTheDocument()
  })

  it('falls back to router.refresh() when no onMerged callback is provided', () => {
    render(<MergeEventButton event={{ id: 'evt-1', name: 'Manual Daytona' }} />)

    fireEvent.click(screen.getByRole('button', { name: /merge/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Complete Merge' }))

    expect(mockRefresh).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('mock-merge-modal')).not.toBeInTheDocument()
  })
})
