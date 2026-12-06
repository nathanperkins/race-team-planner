import { verifyAdminSession } from '@/lib/auth-guards'
import prisma from '@/lib/prisma'
import { redirect } from 'next/navigation'
import styles from './admin.module.css'
import AddEventButton from './AddEventButton'
import ManualEventsList, { type AdminManualEventItem } from './ManualEventsList'
import SyncButton from '@/app/components/SyncButton'
import TriggerReportButton from './TriggerReportButton'
import TeamManagement from './TeamManagement'
import BackfillNicknamesButton from './BackfillNicknamesButton'
import ImportRaceResultButton from './ImportRaceResultButton'
import AdminFeaturePreviewsControl from './AdminFeaturePreviewsControl'
import MaintenanceModeControl from './MaintenanceModeControl'
import { getMaintenanceState, getServerNowMs } from '@/lib/maintenance'

export default async function AdminPage() {
  const guard = await verifyAdminSession()

  if (!guard.authorized) {
    redirect(guard.status === 401 ? '/login' : '/events')
  }

  const [availableCarClasses, rawManualEvents, maintenanceState] = await Promise.all([
    prisma.carClass.findMany({
      where: { externalId: { gte: 0 } },
      select: { id: true, name: true, shortName: true, externalId: true },
      orderBy: [{ shortName: 'asc' }, { name: 'asc' }],
    }),
    prisma.event.findMany({
      where: { externalId: null },
      orderBy: { startTime: 'asc' },
      include: {
        carClasses: {
          select: { id: true, name: true, shortName: true, externalId: true },
          orderBy: { name: 'asc' },
        },
        races: {
          orderBy: { startTime: 'asc' },
          select: {
            id: true,
            startTime: true,
            endTime: true,
            _count: { select: { registrations: true } },
          },
        },
      },
    }),
    getMaintenanceState({ bypassCache: true }),
  ])

  const manualEvents: AdminManualEventItem[] = rawManualEvents.map((event) => ({
    id: event.id,
    name: event.name,
    track: event.track,
    trackConfig: event.trackConfig,
    description: event.description,
    startTime: event.startTime.toISOString(),
    endTime: event.endTime.toISOString(),
    durationMins: event.durationMins,
    licenseGroup: event.licenseGroup,
    tempValue: event.tempValue,
    tempUnits: event.tempUnits,
    relHumidity: event.relHumidity,
    skies: event.skies,
    precipChance: event.precipChance,
    carClasses: event.carClasses,
    races: event.races.map((race) => ({
      id: race.id,
      startTime: race.startTime.toISOString(),
      endTime: race.endTime.toISOString(),
      registrationCount: race._count.registrations,
    })),
  }))

  const serverNowMs = getServerNowMs()
  const maintenanceControlKey = `${maintenanceState.enabled}-${maintenanceState.activatedAt ?? ''}-${maintenanceState.expectedDurationMinutes ?? ''}-${maintenanceState.message ?? ''}`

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
        <p className={styles.description}>
          Add custom events or merge manual placeholder events into synced iRacing events.
        </p>
        <ManualEventsList events={manualEvents} availableCarClasses={availableCarClasses} />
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
          <h2 className={styles.sectionTitle}>Race Results</h2>
          <ImportRaceResultButton />
        </div>
        <p className={styles.description}>
          Import iRacing team race results by Subsession ID for hosted, league, or historical races
          not covered by automated sync.
        </p>
      </section>

      <section id="feature-previews" className={styles.section}>
        <div className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle}>Admin Feature Previews (Local to This Browser)</h2>
        </div>
        <p className={styles.description}>
          Temporary v1.8 admin-only previews stored locally in this browser — hidden from regular
          members and Discord notifications while we gather feedback and tune cutoffs. These preview
          toggles will be removed once features launch.
        </p>
        <AdminFeaturePreviewsControl />
      </section>

      <section id="maintenance" className={styles.section}>
        <div className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle}>Maintenance Mode</h2>
        </div>
        <p className={styles.description}>
          Temporarily display a maintenance screen to all other users (including other admins) and
          pause scheduled cron jobs while you take a backup, deploy, and verify changes.
        </p>
        <MaintenanceModeControl
          key={maintenanceControlKey}
          initialState={maintenanceState}
          initialNowMs={serverNowMs}
        />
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
