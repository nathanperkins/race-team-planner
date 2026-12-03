'use client'

import { Plus } from 'lucide-react'
import { useState } from 'react'
import AddEventModal from './AddEventModal'
import styles from './AddEventButton.module.css'
import type { SyncedCarClassOption } from './customEventSchema'

interface AddEventButtonProps {
  availableCarClasses?: SyncedCarClassOption[]
}

export default function AddEventButton({ availableCarClasses = [] }: AddEventButtonProps) {
  const [isOpen, setIsOpen] = useState(false)

  return (
    <>
      <button className={styles.button} onClick={() => setIsOpen(true)}>
        <Plus size={20} />
        Add Custom Event
      </button>
      {isOpen && (
        <AddEventModal onClose={() => setIsOpen(false)} availableCarClasses={availableCarClasses} />
      )}
    </>
  )
}
