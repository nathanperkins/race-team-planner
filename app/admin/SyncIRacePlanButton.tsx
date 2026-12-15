'use client'

import { useState } from 'react'
import { Link2 } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { syncIRacePlanLinksAction } from '@/app/actions/sync'
import styles from '@/app/components/sync-button.module.css'
import ActionModal from '@/components/ActionModal'
import { createLogger } from '@/lib/logger'

const logger = createLogger('SyncIRacePlanButton')

export default function SyncIRacePlanButton() {
  const router = useRouter()
  const [isActive, setIsActive] = useState(false)
  const [modalStatus, setModalStatus] = useState<'loading' | 'success' | 'error'>('loading')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState<string | undefined>()

  const handleSync = async () => {
    setIsActive(true)
    setModalStatus('loading')
    setTitle('Syncing iRacePlan Links')
    setDescription('Checking upcoming club teams for matching iRacePlan strategies...')

    try {
      const result = await syncIRacePlanLinksAction()

      if (result.success) {
        setModalStatus('success')
        setTitle('iRacePlan Sync Complete')
        if (result.status === 'unconfigured') {
          setDescription('iRacePlan integration is not configured.')
        } else {
          const lines = [
            `• ${result.linkedCount} strategy ${result.linkedCount === 1 ? 'link' : 'links'} populated`,
            `• ${result.candidatesChecked} upcoming team ${result.candidatesChecked === 1 ? 'slot' : 'slots'} checked`,
          ]
          if (result.skippedAmbiguous > 0) {
            lines.push(`• ${result.skippedAmbiguous} ambiguous skipped`)
          }
          setDescription(lines.join('\n'))
        }
        router.refresh()
      } else {
        setModalStatus('error')
        setTitle('iRacePlan Sync Failed')
        setDescription(`Error: ${result.error || 'Unknown error'}`)
        router.refresh()
      }
    } catch (error) {
      setModalStatus('error')
      setTitle('iRacePlan Sync Failed')
      setDescription('An unexpected error occurred.')
      logger.error({ err: error }, 'Manual iRacePlan sync failed with unexpected error')
    }
  }

  return (
    <>
      <button type="button" onClick={handleSync} disabled={isActive} className={styles.syncButton}>
        <Link2 size={16} aria-hidden="true" />
        Sync iRacePlan Links
      </button>

      {isActive && (
        <ActionModal
          status={modalStatus}
          title={title}
          description={description}
          onClose={() => setIsActive(false)}
        />
      )}
    </>
  )
}
