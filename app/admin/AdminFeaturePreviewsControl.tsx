'use client'

import Link from 'next/link'
import { ArrowRight, Eye, Medal, Sparkles, Trophy } from 'lucide-react'
import DentistryThresholdControls from '@/app/components/DentistryThresholdControls'
import { useAdminPreviewSettings } from '@/lib/admin-preview'
import styles from './AdminFeaturePreviewsControl.module.css'

export default function AdminFeaturePreviewsControl() {
  const {
    settings,
    setShowHallOfFameAndTrophyRoom,
    setShowDentistryAwards,
    setDentistryThresholds,
    resetDentistryThresholds,
  } = useAdminPreviewSettings(true)

  const { dentistryThresholds } = settings

  return (
    <div className={styles.wrapper}>
      <div className={styles.scopeNotice}>
        <Eye size={15} className={styles.scopeIcon} aria-hidden="true" />
        <span>
          Enabled by default for admins and stored locally in this browser — toggle off anytime to
          preview the regular member experience without affecting anyone else.
        </span>
      </div>

      <div className={styles.cardsGrid}>
        <div className={styles.card}>
          <div className={styles.cardTop}>
            <div className={styles.cardInfo}>
              <div className={styles.cardTitleRow}>
                <h3 className={styles.cardTitle}>Show Hall of Fame &amp; Trophy Room in Sidebar</h3>
                <span
                  className={`${styles.stateBadge} ${
                    settings.showHallOfFameAndTrophyRoom ? styles.stateOn : styles.stateOff
                  }`}
                >
                  {settings.showHallOfFameAndTrophyRoom ? 'Enabled' : 'Hidden'}
                </span>
              </div>
              <p className={styles.cardDescription}>
                Reveals <strong>Hall of Fame</strong> and <strong>Trophy Room</strong> preview links
                in your Sidebar. Regular members can never see these links or open these pages.
              </p>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={settings.showHallOfFameAndTrophyRoom}
              aria-label="Show Hall of Fame and Trophy Room in Sidebar"
              className={`${styles.switchTrack} ${
                settings.showHallOfFameAndTrophyRoom ? styles.switchTrackOn : ''
              }`}
              onClick={() => setShowHallOfFameAndTrophyRoom(!settings.showHallOfFameAndTrophyRoom)}
            >
              <span
                className={`${styles.switchThumb} ${
                  settings.showHallOfFameAndTrophyRoom ? styles.switchThumbOn : ''
                }`}
              />
            </button>
          </div>

          {settings.showHallOfFameAndTrophyRoom && (
            <div className={styles.quickLinks}>
              <Link href="/hall-of-fame" className={styles.quickLink}>
                <Medal size={14} aria-hidden="true" />
                <span>Open Hall of Fame</span>
                <ArrowRight size={13} aria-hidden="true" />
              </Link>
              <Link href="/trophy-room" className={styles.quickLink}>
                <Trophy size={14} aria-hidden="true" />
                <span>Open Trophy Room</span>
                <ArrowRight size={13} aria-hidden="true" />
              </Link>
            </div>
          )}
        </div>

        <div className={styles.card}>
          <div className={styles.cardTop}>
            <div className={styles.cardInfo}>
              <div className={styles.cardTitleRow}>
                <h3 className={styles.cardTitle}>
                  Show Dentistry Awards Preview (Trophy Room &amp; Event Details)
                </h3>
                <span
                  className={`${styles.stateBadge} ${
                    settings.showDentistryAwards ? styles.stateOn : styles.stateOff
                  }`}
                >
                  {settings.showDentistryAwards ? 'Enabled' : 'Hidden'}
                </span>
              </div>
              <p className={styles.cardDescription}>
                Enables clean-driving Dentistry Award badges in Trophy Room, Event Details, and
                Import Race Result preview. Public Discord embeds never include Dentistry Awards.
              </p>
              <div className={styles.cutoffsSummary}>
                <Sparkles size={13} aria-hidden="true" />
                <span>
                  Active cutoffs: Gold &lt; {dentistryThresholds.gold}x/hr · Silver &lt;{' '}
                  {dentistryThresholds.silver}x/hr · Bronze &lt; {dentistryThresholds.bronze}x/hr
                </span>
              </div>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={settings.showDentistryAwards}
              aria-label="Show Dentistry Awards Preview"
              className={`${styles.switchTrack} ${
                settings.showDentistryAwards ? styles.switchTrackOn : ''
              }`}
              onClick={() => setShowDentistryAwards(!settings.showDentistryAwards)}
            >
              <span
                className={`${styles.switchThumb} ${
                  settings.showDentistryAwards ? styles.switchThumbOn : ''
                }`}
              />
            </button>
          </div>

          {settings.showDentistryAwards && (
            <div className={styles.thresholdPanel}>
              <p className={styles.thresholdHint}>
                Tune cutoffs live here (synced automatically with Trophy Room and Event Details):
              </p>
              <DentistryThresholdControls
                thresholds={dentistryThresholds}
                onChange={setDentistryThresholds}
                onReset={resetDentistryThresholds}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
