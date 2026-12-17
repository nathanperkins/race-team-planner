import { verifyAdminSession } from '@/lib/auth-guards'
import prisma from '@/lib/prisma'
import { redirect } from 'next/navigation'
import styles from './admin.module.css'
import AddEventButton from './AddEventButton'
import ImportCustomEventsButton from './ImportCustomEventsButton'
import ManualEventsList, { type AdminManualEventItem } from './ManualEventsList'
import PinnedEventsOverview, { type AdminPinnedEventItem } from './PinnedEventsOverview'
import SyncButton from '@/app/components/SyncButton'
import TriggerReportButton from './TriggerReportButton'
import TeamManagement from './TeamManagement'
import CarClassManagement from './CarClassManagement'
import BackfillNicknamesButton from './BackfillNicknamesButton'
import ImportRaceResultButton from './ImportRaceResultButton'
import MaintenanceModeControl from './MaintenanceModeControl'
import SyncIRacePlanButton from './SyncIRacePlanButton'
import IRacePlanSyncStatus from './IRacePlanSyncStatus'
import DuplicateSyncedEventsTool from './DuplicateSyncedEventsTool'
import { isIRacePlanSyncEnabled } from '@/lib/config'
import { getMaintenanceState, getServerNowMs } from '@/lib/maintenance'
import { isEventPinActive } from '@/lib/pinned-events'

export default async function AdminPage() {
  const guard = await verifyAdminSession()

  if (!guard.authorized) {
    redirect(guard.status === 401 ? '/login' : '/events')
  }

  const now = new Date()

  const [availableCarClasses, rawManualEvents, rawPinnedEvents, maintenanceState] =
    await Promise.all([
      prisma.carClass.findMany({
        where: { externalId: { gte: 0 } },
        select: { id: true, name: true, shortName: true, alias: true, externalId: true },
        orderBy: [{ shortName: 'asc' }, { name: 'asc' }],
      }),
      prisma.event.findMany({
        where: { externalId: null },
        orderBy: { startTime: 'asc' },
        include: {
          carClasses: {
            select: { id: true, name: true, shortName: true, alias: true, externalId: true },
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
      prisma.event.findMany({
        where: {
          pinnedAt: { not: null },
          endTime: { gt: now },
        },
        orderBy: [{ startTime: 'asc' }, { pinnedAt: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          name: true,
          track: true,
          trackConfig: true,
          startTime: true,
          endTime: true,
          pinnedAt: true,
          pinNote: true,
          lastDiscordAnnouncedAt: true,
          lastDiscordAnnouncedBy: true,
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
    sportingRuleset: event.sportingRuleset,
    carClasses: event.carClasses,
    races: event.races.map((race) => ({
      id: race.id,
      startTime: race.startTime.toISOString(),
      endTime: race.endTime.toISOString(),
      registrationCount: race._count.registrations,
    })),
  }))

  const pinnedEvents: AdminPinnedEventItem[] = (rawPinnedEvents ?? [])
    .filter(
      (event): event is typeof event & { pinnedAt: Date } =>
        event.pinnedAt !== null && isEventPinActive(event, now)
    )
    .map((event) => ({
      id: event.id,
      name: event.name,
      track: event.track,
      trackConfig: event.trackConfig,
      startTime: event.startTime.toISOString(),
      endTime: event.endTime.toISOString(),
      pinnedAt: event.pinnedAt.toISOString(),
      pinNote: event.pinNote ?? null,
      lastDiscordAnnouncedAt: event.lastDiscordAnnouncedAt
        ? event.lastDiscordAnnouncedAt.toISOString()
        : null,
      lastDiscordAnnouncedBy: event.lastDiscordAnnouncedBy ?? null,
    }))

  const existingManualEventNames = manualEvents.map((event) => event.name)
  const serverNowMs = getServerNowMs()
  const maintenanceControlKey = `${maintenanceState.enabled}-${maintenanceState.activatedAt ?? ''}-${maintenanceState.expectedDurationMinutes ?? ''}-${maintenanceState.message ?? ''}`
  const iracePlanSyncEnabled = isIRacePlanSyncEnabled()

  return (
    <div className={styles.container}>
      <header className={styles.header}>
        <h1 className={styles.title}>Admin Panel</h1>
      </header>

      <section className={styles.section}>
        <div className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle}>Event Management</h2>
          <div className={styles.sectionActions}>
            <ImportCustomEventsButton
              availableCarClasses={availableCarClasses}
              existingEventNames={existingManualEventNames}
            />
            <AddEventButton availableCarClasses={availableCarClasses} />
          </div>
        </div>
        <p className={styles.description}>
          Add custom events manually, bulk-import from CSV/JSON, manage active pinned events, or
          merge manual placeholder events into synced iRacing events.
        </p>
        <PinnedEventsOverview events={pinnedEvents} />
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

      <section id="car-classes" className={styles.section}>
        <div className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle}>Car Class Management</h2>
        </div>
        <p className={styles.description}>
          Assign display aliases to standardize iRacing car class names or combine legacy/duplicate
          classes across events, filters, registrations, and the Trophy Room.
        </p>
        <CarClassManagement />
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
          <h2 className={styles.sectionTitle}>Feature Previews</h2>
        </div>
        <div className={styles.previewPlaceholder}>
          <p className={styles.previewPlaceholderTitle}>
            There are no preview features at the moment.
          </p>
          <p className={styles.emptyText}>
            Upcoming features in internal admin preview will appear here before launch.
          </p>
        </div>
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
          {iracePlanSyncEnabled && <SyncIRacePlanButton />}
          <TriggerReportButton />
          <BackfillNicknamesButton />
        </div>
        <p className={styles.description}>Manually trigger system tasks.</p>
        {iracePlanSyncEnabled && <IRacePlanSyncStatus />}
        <DuplicateSyncedEventsTool />
      </section>
    </div>
  )
}
