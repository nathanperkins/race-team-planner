'use client'
import { CheckCircle2 } from 'lucide-react'
import styles from '../app/roster/roster.module.css'

interface Props {
  completedCount: number
  className?: string
}

export default function CompletedEventsButton({ completedCount, className }: Props) {
  return (
    <div className={`${styles.statItem}${className ? ` ${className}` : ''}`}>
      <span className={styles.statValue}>{completedCount}</span>
      <div className={styles.statLabel}>
        <CheckCircle2 size={14} />
        Completed
      </div>
    </div>
  )
}
