'use client'

import { FileUp } from 'lucide-react'
import { useRef, useState } from 'react'
import type { SyncedCarClassOption } from './customEventSchema'
import styles from './ImportCustomEventsButton.module.css'
import ImportCustomEventsModal from './ImportCustomEventsModal'

interface ImportCustomEventsButtonProps {
  availableCarClasses?: SyncedCarClassOption[]
  existingEventNames?: string[]
}

export default function ImportCustomEventsButton({
  availableCarClasses = [],
  existingEventNames = [],
}: ImportCustomEventsButtonProps) {
  const [isOpen, setIsOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)

  const handleClose = () => {
    setIsOpen(false)
    triggerRef.current?.focus()
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={styles.button}
        onClick={() => setIsOpen(true)}
      >
        <FileUp size={18} aria-hidden="true" />
        Import Events
      </button>
      {isOpen && (
        <ImportCustomEventsModal
          onClose={handleClose}
          availableCarClasses={availableCarClasses}
          existingEventNames={existingEventNames}
        />
      )}
    </>
  )
}
