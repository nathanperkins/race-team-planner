import { dateWithTime } from '@/lib/date-utils'
import type { SeedClubContext } from './club'
import {
  type SeedDb,
  type UserRegistrationSpec,
  upsertEvent,
  upsertRace,
  upsertRaceTeam,
  upsertRegistration,
} from './factories'
import { HOUR_MS, SEED_IDS } from './ids'

/**
 * Seeds Section 4 (upcoming events, overlaps, boundary touch, RaceTeam slots, iRacePlan URL)
 * and Section 4b (±3 day Merge Event window candidates).
 */
export async function seedUpcomingEvents(prisma: SeedDb, ctx: SeedClubContext): Promise<void> {
  const { gt3, lmp2, gtp } = ctx.carClasses
  const allCarClassIds = ctx.allCarClassIds

  // 4. Upcoming Events & Races (#19 sorting, #224 overlap warnings, #118 RaceTeam, #16 iRacePlan)
  const sebringStart = dateWithTime(30, 14, 0)
  const sebringRace1End = new Date(sebringStart.getTime() + 12 * HOUR_MS)
  const sebringRace2Start = dateWithTime(31, 6, 0)
  const sebringRace2End = new Date(sebringRace2Start.getTime() + 12 * HOUR_MS)

  const sebring = await upsertEvent(prisma, {
    id: SEED_IDS.events.sebringUpcoming,
    name: '[MOCK] Sebring 12hr',
    track: 'Sebring International Raceway',
    trackConfig: 'International',
    iracingTrackId: 95,
    startTime: sebringStart,
    endTime: sebringRace2End,
    durationMins: 720,
    seriesId: 444,
    seasonId: 5201,
    raceWeekNum: 4,
    description:
      'THIS IS MOCK DATA. The classic 12 hour endurance race around the bumps of Sebring.',
    tempValue: 78,
    tempUnits: 0,
    relHumidity: 65,
    skies: 1,
    precipChance: 15,
    licenseGroup: 3,
    sportingRuleset: 'IMSA',
    carClassIds: allCarClassIds,
  })

  const sebringRace1 = await upsertRace(prisma, {
    id: SEED_IDS.races.sebring1,
    eventId: sebring.id,
    startTime: sebringStart,
    endTime: sebringRace1End,
    teamsAssigned: true,
    maxDriversPerTeam: 4,
  })

  const sebringRace2 = await upsertRace(prisma, {
    id: SEED_IDS.races.sebring2,
    eventId: sebring.id,
    startTime: sebringRace2Start,
    endTime: sebringRace2End,
    teamsAssigned: false,
  })

  // Overlapping upcoming event: strictly overlaps sebringRace1 (starts 4h into Sebring Race 1)
  const atlantaStart = new Date(sebringStart.getTime() + 4 * HOUR_MS)
  const atlantaEnd = new Date(atlantaStart.getTime() + 6 * HOUR_MS)

  const atlanta = await upsertEvent(prisma, {
    id: SEED_IDS.events.atlantaUpcoming,
    name: '[MOCK] Atlanta 6hr Endurance',
    track: 'Road Atlanta',
    trackConfig: 'Full Course',
    iracingTrackId: 127,
    startTime: atlantaStart,
    endTime: atlantaEnd,
    durationMins: 360,
    seriesId: 444,
    seasonId: 5201,
    raceWeekNum: 4,
    description: 'THIS IS MOCK DATA. Overlaps with Sebring 12hr Race 1 to showcase warnings.',
    tempValue: 74,
    tempUnits: 0,
    relHumidity: 55,
    skies: 0,
    precipChance: 10,
    licenseGroup: 3,
    sportingRuleset: 'IMSA',
    carClassIds: [gt3.id, gtp.id],
  })

  const atlantaRace1 = await upsertRace(prisma, {
    id: SEED_IDS.races.atlanta1,
    eventId: atlanta.id,
    startTime: atlantaStart,
    endTime: atlantaEnd,
  })

  // Exact back-to-back boundary touch with sebringRace1 (endA === startB) AND durationMins: null
  const watkinsSprintStart = new Date(sebringRace1End.getTime())
  const watkinsSprintEnd = new Date(watkinsSprintStart.getTime() + 2 * HOUR_MS)

  const watkinsSprint = await upsertEvent(prisma, {
    id: SEED_IDS.events.watkinsSprintUpcoming,
    name: '[MOCK] Watkins Glen Sprint',
    track: 'Watkins Glen International',
    trackConfig: 'Boot',
    iracingTrackId: 433,
    startTime: watkinsSprintStart,
    endTime: watkinsSprintEnd,
    durationMins: null, // Exercises "missing duration sorted last" in durationDesc sort
    seriesId: 512,
    seasonId: 5201,
    raceWeekNum: 4,
    description:
      'THIS IS MOCK DATA. Starts at the exact end of Sebring Race 1 (back-to-back, no overlap) and omits durationMins.',
    tempValue: 66,
    tempUnits: 0,
    relHumidity: 50,
    skies: 1,
    precipChance: 20,
    licenseGroup: 4,
    sportingRuleset: 'NONE',
    carClassIds: [gt3.id],
  })

  const watkinsSprintRace1 = await upsertRace(prisma, {
    id: SEED_IDS.races.watkinsSprint1,
    eventId: watkinsSprint.id,
    startTime: watkinsSprintStart,
    endTime: watkinsSprintEnd,
  })

  // Longest upcoming event (24h) to produce a distinct durationDesc sort order
  const monzaStart = dateWithTime(45, 12, 0)
  const monzaEnd = new Date(monzaStart.getTime() + 24 * HOUR_MS)

  const monza = await upsertEvent(prisma, {
    id: SEED_IDS.events.monzaUpcoming,
    name: '[MOCK] Monza 24hr Special',
    track: 'Autodromo Nazionale Monza',
    trackConfig: 'Grand Prix',
    iracingTrackId: 239,
    startTime: monzaStart,
    endTime: monzaEnd,
    durationMins: 1440,
    seriesId: 400,
    seasonId: 5201,
    raceWeekNum: 6,
    description: 'THIS IS MOCK DATA. Full 24-hour endurance special at Monza.',
    tempValue: 72,
    tempUnits: 0,
    relHumidity: 48,
    skies: 0,
    precipChance: 5,
    licenseGroup: 3,
    sportingRuleset: 'DTM',
    carClassIds: allCarClassIds,
  })

  const monzaRace1 = await upsertRace(prisma, {
    id: SEED_IDS.races.monza1,
    eventId: monza.id,
    startTime: monzaStart,
    endTime: monzaEnd,
  })

  // 4b. Merge Event window fixtures (#410): manual placeholder event with 1 in-window (±3 days)
  //     and 1 out-of-window (> 3 days) synced iRacing target candidates
  const manualMergeStart = dateWithTime(18, 13, 0)
  const manualMergeEnd = new Date(manualMergeStart.getTime() + 6 * HOUR_MS)

  const manualMergeEvent = await upsertEvent(prisma, {
    id: SEED_IDS.events.manualMergeSource,
    name: '[MOCK] Manual Interlagos 6hr (Merge Candidate)',
    track: 'Autódromo José Carlos Pace',
    trackConfig: 'Grand Prix',
    startTime: manualMergeStart,
    endTime: manualMergeEnd,
    durationMins: 360,
    externalId: null,
    description:
      'THIS IS MOCK DATA. Manual placeholder event with an in-window (±3 days) and out-of-window synced target.',
    licenseGroup: 3,
    sportingRuleset: 'IMSA',
    carClassIds: [gt3.id, gtp.id],
  })

  const manualMergeRace1 = await upsertRace(prisma, {
    id: SEED_IDS.races.manualMerge1,
    eventId: manualMergeEvent.id,
    startTime: manualMergeStart,
    endTime: manualMergeEnd,
  })

  const syncedInWindowStart = dateWithTime(19, 13, 0)
  const syncedInWindowEnd = new Date(syncedInWindowStart.getTime() + 6 * HOUR_MS)
  const seededDiscoveryNotifiedAt = new Date(syncedInWindowStart.getTime() - 21 * 24 * HOUR_MS)

  const syncedInWindowEvent = await upsertEvent(prisma, {
    id: SEED_IDS.events.syncedMergeInWindow,
    externalId: 'ir_seed_interlagos_6hr',
    name: '[MOCK] Official Interlagos 6hr (Synced)',
    track: 'Autódromo José Carlos Pace',
    trackConfig: 'Grand Prix',
    iracingTrackId: 178,
    startTime: syncedInWindowStart,
    endTime: syncedInWindowEnd,
    durationMins: 360,
    seriesId: 444,
    seasonId: 5201,
    raceWeekNum: 2,
    description: 'THIS IS MOCK DATA. Synced iRacing event within ±3 days of Manual Interlagos 6hr.',
    licenseGroup: 3,
    sportingRuleset: 'NEC',
    discoveryNotifiedAt: seededDiscoveryNotifiedAt,
    carClassIds: [gt3.id, gtp.id],
  })

  await upsertRace(prisma, {
    id: SEED_IDS.races.syncedMergeInWindow1,
    externalId: 'ir_seed_interlagos_6hr_r1',
    eventId: syncedInWindowEvent.id,
    startTime: syncedInWindowStart,
    endTime: syncedInWindowEnd,
  })

  const syncedOutOfWindowStart = dateWithTime(24, 13, 0)
  const syncedOutOfWindowEnd = new Date(syncedOutOfWindowStart.getTime() + 4 * HOUR_MS)

  const syncedOutOfWindowEvent = await upsertEvent(prisma, {
    id: SEED_IDS.events.syncedMergeOutOfWindow,
    externalId: 'ir_seed_okayama_4hr',
    name: '[MOCK] Official Okayama 4hr (Synced)',
    track: 'Okayama International Circuit',
    trackConfig: 'Full Course',
    iracingTrackId: 166,
    startTime: syncedOutOfWindowStart,
    endTime: syncedOutOfWindowEnd,
    durationMins: 240,
    seriesId: 444,
    seasonId: 5201,
    raceWeekNum: 3,
    description:
      'THIS IS MOCK DATA. Synced iRacing event outside ±3 days of Manual Interlagos 6hr (visible via Show All).',
    licenseGroup: 3,
    sportingRuleset: 'NONE',
    discoveryNotifiedAt: seededDiscoveryNotifiedAt,
    carClassIds: [gt3.id],
  })

  await upsertRace(prisma, {
    id: SEED_IDS.races.syncedMergeOutOfWindow1,
    externalId: 'ir_seed_okayama_4hr_r1',
    eventId: syncedOutOfWindowEvent.id,
    startTime: syncedOutOfWindowStart,
    endTime: syncedOutOfWindowEnd,
  })

  // Canonical RaceTeam slots for upcoming Sebring Race 1 (#118 & #16)
  const sebringRedTeamSlot = await upsertRaceTeam(prisma, {
    raceId: sebringRace1.id,
    teamId: SEED_IDS.teams.red,
    carClassId: gt3.id,
    iracePlanUrl: 'https://iraceplan.com/plan/mock-sebring-12hr-red-gt3',
  })

  const sebringBlueTeamSlot = await upsertRaceTeam(prisma, {
    raceId: sebringRace1.id,
    teamId: SEED_IDS.teams.blue,
    carClassId: gtp.id,
    iracePlanUrl: null,
  })

  // Pre-allocated empty RaceTeam slot (zero assigned drivers) on upcoming Sebring Race 1
  await upsertRaceTeam(prisma, {
    raceId: sebringRace1.id,
    teamId: SEED_IDS.teams.green,
    carClassId: lmp2.id,
    iracePlanUrl: null,
  })

  // Upcoming registrations (keeping raceTeamId, teamId, and carClassId strictly in sync)
  const upcomingUserRegistrations: readonly UserRegistrationSpec[] = [
    // Sebring Race 1 (6 registrations: 3 on Red GT3, 2 on Blue GTP, 1 unassigned LMP2)
    {
      userId: SEED_IDS.users.alice,
      raceId: sebringRace1.id,
      raceTeam: sebringRedTeamSlot,
      notes: 'Lead stint & strategy coordination.',
    },
    {
      userId: SEED_IDS.users.bob,
      raceId: sebringRace1.id,
      raceTeam: sebringRedTeamSlot,
      notes: 'Looking forward to this one!',
    },
    {
      userId: SEED_IDS.users.david,
      raceId: sebringRace1.id,
      raceTeam: sebringRedTeamSlot,
      notes: 'Consistent pace wins races.',
    },
    {
      userId: SEED_IDS.users.charlie,
      raceId: sebringRace1.id,
      raceTeam: sebringBlueTeamSlot,
      notes: 'Hunting for the win.',
    },
    {
      userId: SEED_IDS.users.henry,
      raceId: sebringRace1.id,
      raceTeam: sebringBlueTeamSlot,
      notes: 'Just here for fun!',
    },
    {
      userId: SEED_IDS.users.frank,
      raceId: sebringRace1.id,
      carClassId: lmp2.id,
      notes: 'First endurance race!',
    },
    // Sebring Race 2 (3 registrations, unassigned)
    { userId: SEED_IDS.users.david, raceId: sebringRace2.id, carClassId: lmp2.id, notes: null },
    { userId: SEED_IDS.users.emma, raceId: sebringRace2.id, carClassId: gt3.id, notes: null },
    { userId: SEED_IDS.users.frank, raceId: sebringRace2.id, carClassId: gtp.id, notes: null },
    // Atlanta 6hr (2 registrations — Alice strictly overlaps Sebring Race 1!)
    {
      userId: SEED_IDS.users.alice,
      raceId: atlantaRace1.id,
      carClassId: gt3.id,
      notes: 'Overlaps Sebring Race 1 for overlap warning showcase.',
    },
    {
      userId: SEED_IDS.users.grace,
      raceId: atlantaRace1.id,
      carClassId: gt3.id,
      notes: 'Ready for Road Atlanta.',
    },
    // Watkins Glen Sprint (1 registration — Alice exact back-to-back after Sebring Race 1!)
    {
      userId: SEED_IDS.users.alice,
      raceId: watkinsSprintRace1.id,
      carClassId: gt3.id,
      notes: 'Exact back-to-back boundary touch after Sebring Race 1.',
    },
    // Monza 24hr (3 registrations)
    { userId: SEED_IDS.users.bob, raceId: monzaRace1.id, carClassId: gt3.id, notes: null },
    { userId: SEED_IDS.users.emma, raceId: monzaRace1.id, carClassId: lmp2.id, notes: null },
    { userId: SEED_IDS.users.grace, raceId: monzaRace1.id, carClassId: gtp.id, notes: null },
    // Manual Interlagos 6hr merge candidate (2 registrations ready to migrate on merge)
    {
      userId: SEED_IDS.users.bob,
      raceId: manualMergeRace1.id,
      carClassId: gt3.id,
      notes: 'Registered on manual event before iRacing schedule sync.',
    },
    {
      userId: SEED_IDS.users.emma,
      raceId: manualMergeRace1.id,
      carClassId: gtp.id,
      notes: null,
    },
  ]

  for (const reg of upcomingUserRegistrations) {
    await upsertRegistration(prisma, reg)
  }
}
