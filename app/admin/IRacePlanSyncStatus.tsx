import { AlertTriangle, CheckCircle2 } from 'lucide-react'
import FormattedDate from '@/components/FormattedDate'
import { isIRacePlanSyncEnabled } from '@/lib/config'
import { SyncSource, SyncStatus } from '@/lib/generated/prisma/enums'
import prisma from '@/lib/prisma'
import styles from './admin.module.css'

export default async function IRacePlanSyncStatus() {
  if (!isIRacePlanSyncEnabled()) {
    return null
  }

  const latestLog = await prisma.syncLog.findFirst({
    where: {
      source: { in: [SyncSource.IRACEPLAN_CRON, SyncSource.IRACEPLAN_MANUAL] },
      status: { in: [SyncStatus.SUCCESS, SyncStatus.FAILURE] },
    },
    orderBy: [{ endTime: 'desc' }, { startTime: 'desc' }],
    select: {
      status: true,
      startTime: true,
      endTime: true,
      count: true,
      error: true,
    },
  })

  if (!latestLog) {
    return (
      <p className={styles.iracePlanStatusMuted}>
        iRacePlan auto-sync is enabled (no completed sync runs yet).
      </p>
    )
  }

  const timestamp = latestLog.endTime ?? latestLog.startTime

  if (latestLog.status === SyncStatus.FAILURE) {
    return (
      <div role="alert" className={styles.iracePlanStatusError}>
        <AlertTriangle size={16} aria-hidden="true" />
        <div className={styles.iracePlanStatusErrorBody}>
          <strong>iRacePlan Sync Failed</strong> (last attempt: <FormattedDate date={timestamp} />)
          {latestLog.error && (
            <div className={styles.iracePlanStatusErrorDetail}>{latestLog.error}</div>
          )}
        </div>
      </div>
    )
  }

  const linkedCount = latestLog.count ?? 0
  return (
    <div className={styles.iracePlanStatusSuccess}>
      <CheckCircle2 size={15} aria-hidden="true" />
      <span>
        iRacePlan last synced <FormattedDate date={timestamp} /> ({linkedCount}{' '}
        {linkedCount === 1 ? 'link' : 'links'} populated)
      </span>
    </div>
  )
}
