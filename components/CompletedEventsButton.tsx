import Link from 'next/link'
import { CheckCircle2 } from 'lucide-react'
import styles from '../app/roster/roster.module.css'

interface Props {
  userId: string
  completedCount: number
  className?: string
}

export default function CompletedEventsButton({ userId, completedCount, className }: Props) {
  return (
    <Link
      href={`/users/${userId}/registrations?filter=completed`}
      className={`${styles.statItem}${className ? ` ${className}` : ''}`}
      title="Qualifying SRG team race finishes"
    >
      <span className={styles.statValue}>{completedCount}</span>
      <span className={styles.statLabel}>
        <CheckCircle2 size={14} />
        Completed
      </span>
    </Link>
  )
}
