'use client'

import Link from 'next/link'
import { Eye, Settings2, Sparkles } from 'lucide-react'
import styles from './AdminFeaturePreviewBanner.module.css'

interface AdminFeaturePreviewBannerProps {
  feature: 'hall-of-fame' | 'trophy-room'
  children?: React.ReactNode
}

const COPY_BY_FEATURE = {
  'hall-of-fame': {
    title: "Secret Upcoming Feature — Admin Preview (Shhh, don't tell anybody yet!)",
    description:
      'Hall of Fame is hidden from regular members in v1.8 while we gather feedback before general release. Preview toggles are stored locally in this browser only and will be removed once launched.',
  },
  'trophy-room': {
    title: "Secret Upcoming Feature — Admin Preview (Shhh, don't tell anybody yet!)",
    description:
      'Trophy Room (and Dentistry Awards) are hidden from regular members and Discord notifications in v1.8 while we gather feedback and tune Dentistry Award cutoffs before launch. All preview toggles and cutoff tweaks are local to this browser only.',
  },
} as const

export default function AdminFeaturePreviewBanner({
  feature,
  children,
}: AdminFeaturePreviewBannerProps) {
  const copy = COPY_BY_FEATURE[feature]

  return (
    <aside
      className={styles.banner}
      aria-label="Admin feature preview notice"
      data-testid="admin-preview-banner"
    >
      <div className={styles.topRow}>
        <div className={styles.titleBlock}>
          <div className={styles.badgeRow}>
            <span className={styles.pill}>
              <Sparkles size={12} aria-hidden="true" />
              Admin Preview
            </span>
            <span className={styles.localPill}>
              <Eye size={12} aria-hidden="true" />
              Local to this browser · Temporary for v1.8
            </span>
          </div>
          <h2 className={styles.title}>{copy.title}</h2>
          <p className={styles.description}>{copy.description}</p>
        </div>

        <Link href="/admin#feature-previews" className={styles.manageLink}>
          <Settings2 size={14} aria-hidden="true" />
          <span>Manage preview toggles</span>
        </Link>
      </div>

      {children && <div className={styles.controlsSlot}>{children}</div>}
    </aside>
  )
}
