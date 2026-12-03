'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { GitMerge } from 'lucide-react'
import styles from './AddEventButton.module.css'
import MergeEventModal from './MergeEventModal'
import type { MergeEventSuccessResult } from './mergeEventActions'

interface MergeEventButtonProps {
  event: {
    id: string
    name: string
  }
  onMerged?: (result: MergeEventSuccessResult) => void
}

export default function MergeEventButton({ event, onMerged }: MergeEventButtonProps) {
  const router = useRouter()
  const [isOpen, setIsOpen] = useState(false)

  const handleMerged = (result: MergeEventSuccessResult) => {
    setIsOpen(false)
    if (onMerged) {
      onMerged(result)
    } else {
      router.refresh()
    }
  }

  return (
    <>
      <button
        type="button"
        className={styles.button}
        onClick={() => setIsOpen(true)}
        title="Merge into Synced Event"
        style={{ padding: '0.4rem 0.8rem', fontSize: '0.875rem' }}
      >
        <GitMerge size={14} /> Merge
      </button>

      {isOpen && (
        <MergeEventModal
          sourceEventId={event.id}
          sourceEventName={event.name}
          onClose={() => setIsOpen(false)}
          onMerged={handleMerged}
        />
      )}
    </>
  )
}
