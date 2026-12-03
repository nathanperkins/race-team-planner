import { verifyAdminSession } from '@/lib/auth-guards'
import prisma from '@/lib/prisma'
import { redirect } from 'next/navigation'
import styles from './admin.module.css'
import AddEventButton from './AddEventButton'
import SyncButton from '@/app/components/SyncButton'
import TriggerReportButton from './TriggerReportButton'
import TeamManagement from './TeamManagement'
import BackfillNicknamesButton from './BackfillNicknamesButton'

export default async function AdminPage() {
  const guard = await verifyAdminSession()

  if (!guard.authorized) {
    redirect(guard.status === 401 ? '/login' : '/events')
  }

  const availableCarClasses = await prisma.carClass.findMany({
    where: { externalId: { gte: 0 } },
    select: { id: true, name: true, shortName: true, externalId: true },
    orderBy: [{ shortName: 'asc' }, { name: 'asc' }],
  })

  return (
    <div className={styles.container}>
      <header className={styles.header}>
        <h1 className={styles.title}>Admin Panel</h1>
      </header>

      <section className={styles.section}>
        <div className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle}>Event Management</h2>
          <AddEventButton availableCarClasses={availableCarClasses} />
        </div>
        <p className={styles.description}>Add custom events to the database.</p>
      </section>

      <section className={styles.section}>
        <div className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle}>Global Team Management</h2>
        </div>
        <p className={styles.description}>
          Add teams by iRacing Team ID. Team names are automatically fetched from the iRacing API.
        </p>
        <TeamManagement />
      </section>

      <section className={styles.section}>
        <div className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle}>System Operations</h2>
        </div>
        <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
          <SyncButton />
          <TriggerReportButton />
          <BackfillNicknamesButton />
        </div>
        <p className={styles.description}>Manually trigger system tasks.</p>
      </section>
    </div>
  )
}
