'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { AlertTriangle, ArrowRight } from 'lucide-react'
import type { TeamSummary } from '@/lib/team-onboarding-utils'
import styles from './MissingTeamsBanner.module.css'

interface MissingTeamsBannerProps {
  missingTeams: TeamSummary[]
}

const HIDDEN_PATHS = ['/profile', '/login', '/expectations']

export default function MissingTeamsBanner({ missingTeams }: MissingTeamsBannerProps) {
  const pathname = usePathname()

  if (missingTeams.length === 0) {
    return null
  }

  if (HIDDEN_PATHS.some((path) => pathname === path || pathname?.startsWith(`${path}/`))) {
    return null
  }

  const teamNames = missingTeams.map((team) => team.name).join(', ')
  const plural = missingTeams.length === 1 ? 'team' : 'teams'

  return (
    <div className={styles.banner} role="alert" data-testid="missing-teams-banner">
      <div className={styles.content}>
        <div className={styles.iconWrapper} aria-hidden="true">
          <AlertTriangle size={20} />
        </div>
        <div className={styles.text}>
          <strong className={styles.heading}>
            Action required: missing {missingTeams.length} required iRacing {plural} ({teamNames}).
          </strong>{' '}
          <span className={styles.detail}>
            Accept your pending invite in iRacing and sync your teams — or poke an admin in Discord
            if you haven&apos;t received an invite yet.
          </span>
        </div>
      </div>
      <Link href="/profile#teams" className={styles.cta}>
        <span>Check &amp; Sync on Profile</span>
        <ArrowRight size={15} />
      </Link>
    </div>
  )
}
