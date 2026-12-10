'use client'

import { Eye, Sparkles } from 'lucide-react'
import DentistryThresholdControls from '@/app/components/DentistryThresholdControls'
import { useAdminPreviewSettings } from '@/lib/admin-preview'
import styles from './AdminFeaturePreviewsControl.module.css'

export default function AdminFeaturePreviewsControl() {
  const { settings, setShowDentistryAwards, setDentistryThresholds, resetDentistryThresholds } =
    useAdminPreviewSettings(true)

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
