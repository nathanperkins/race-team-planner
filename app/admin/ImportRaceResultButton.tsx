'use client'

import { Download } from 'lucide-react'
import { useRef, useState } from 'react'
import styles from './AddEventButton.module.css'
import ImportRaceResultModal from './ImportRaceResultModal'

export default function ImportRaceResultButton() {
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
        <Download size={18} aria-hidden="true" />
        Import Race Result
      </button>
      {isOpen && <ImportRaceResultModal onClose={handleClose} />}
    </>
  )
}
