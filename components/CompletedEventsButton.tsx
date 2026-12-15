import Link from 'next/link'
import { CheckCircle2 } from 'lucide-react'
import styles from '../app/roster/roster.module.css'

interface Props {
  userId: string
  completedCount: number
  className?: string
  clubName?: string | null
}

export default function CompletedEventsButton({
  userId,
  completedCount,
  className,
  clubName,
}: Props) {
  const normalizedClub = clubName?.trim() || null
  const title = normalizedClub
    ? `Qualifying ${normalizedClub} team race finishes`
    : 'Qualifying team race finishes'

  return (
    <Link
      href={`/users/${userId}/registrations?filter=completed`}
      className={`${styles.statItem}${className ? ` ${className}` : ''}`}
      title={title}
    >
      <span className={styles.statValue}>{completedCount}</span>
      <span className={styles.statLabel}>
        <CheckCircle2 size={14} />
        Completed
      </span>
    </Link>
  )
}
