import { dateWithTime } from '@/lib/date-utils'
import { RegistrationOutcome, ResultsSyncStatus } from '@/lib/generated/prisma/enums'
import type { SeedClubContext } from './club'
import {
  type SeedDb,
  upsertEvent,
  upsertRace,
  upsertRaceTeam,
  upsertRegistration,
} from './factories'
import { HOUR_MS, SEED_IDS } from './ids'

export interface CompletedEventRef {
  eventId: string
  raceId: string
  startTime: Date
}

export interface CompletedEventsContext {
  petit: CompletedEventRef
  spa: CompletedEventRef
  daytona: CompletedEventRef
  pastSebring: CompletedEventRef
  bathurst: CompletedEventRef
  watkins: CompletedEventRef
  imola: CompletedEventRef
  laguna: CompletedEventRef
  nurbSolo: CompletedEventRef
  zolder: CompletedEventRef
}

/**
 * Seeds Sections 5a–5m: completed events, races, canonical RaceTeams, and registrations
 * spanning 2025 S4–2026 S4 across all active RegistrationOutcome states and Pending Sync.
 */
export async function seedCompletedEvents(
  prisma: SeedDb,
  ctx: SeedClubContext
): Promise<CompletedEventsContext> {
  const { gt3, lmp2, gtp } = ctx.carClasses
  const allCarClassIds = ctx.allCarClassIds

  // 5a. Petit Le Mans 6hr (2026 S4) — Dual Gold (Gold Podium + Gold Dentistry) + completed iRacePlan URL
  const petitStart = new Date('2026-10-24T14:00:00.000Z')
  const petitEnd = new Date(petitStart.getTime() + 6 * HOUR_MS)

  const petitEvent = await upsertEvent(prisma, {
    id: SEED_IDS.events.petitCompleted,
    name: '[MOCK] Petit Le Mans 6hr',
    track: 'Road Atlanta',
    trackConfig: 'Full Course',
    startTime: petitStart,
    endTime: petitEnd,
    durationMins: 360,
    seriesId: 444,
    seasonId: 5204,
    raceWeekNum: 6,
    description: 'THIS IS MOCK DATA. Completed 6-hour endurance victory with Gold Dentistry.',
    sportingRuleset: 'IMSA',
    carClassIds: allCarClassIds,
  })

  const petitRace = await upsertRace(prisma, {
    id: SEED_IDS.races.petit1,
    eventId: petitEvent.id,
    startTime: petitStart,
    endTime: petitEnd,
    teamsAssigned: true,
    resultsSyncStatus: ResultsSyncStatus.COMPLETE,
    resultsSyncedAt: new Date('2026-10-24T21:00:00.000Z'),
  })

  const petitRedTeamSlot = await upsertRaceTeam(prisma, {
    raceId: petitRace.id,
    teamId: SEED_IDS.teams.red,
    carClassId: gt3.id,
    iracePlanUrl: 'https://iraceplan.com/plan/mock-petit-le-mans-red-gt3',
  })

  for (const userId of [SEED_IDS.users.alice, SEED_IDS.users.bob, SEED_IDS.users.david]) {
    await upsertRegistration(prisma, {
      userId,
      raceId: petitRace.id,
      raceTeam: petitRedTeamSlot,
      resultOutcome: RegistrationOutcome.VERIFIED,
    })
  }

  // 5b. Spa 3hr Endurance (2026 S2) — Bronze Podium + Bronze Dentistry + 0-lap driver + guest driver
  const spaStart = new Date('2026-04-18T14:00:00.000Z')
  const spaEnd = new Date(spaStart.getTime() + 3 * HOUR_MS)

  const spaEvent = await upsertEvent(prisma, {
    id: SEED_IDS.events.spaCompleted,
    name: '[MOCK] Spa 3hr Endurance',
    track: 'Circuit de Spa-Francorchamps',
    trackConfig: 'Grand Prix Pits',
    startTime: spaStart,
    endTime: spaEnd,
    durationMins: 180,
    seriesId: 444,
    seasonId: 5102,
    raceWeekNum: 5,
    description: 'THIS IS MOCK DATA. Completed 3-hour endurance race at Spa.',
    sportingRuleset: 'NONE',
    carClassIds: allCarClassIds,
  })

  const spaRace = await upsertRace(prisma, {
    id: SEED_IDS.races.spa1,
    eventId: spaEvent.id,
    startTime: spaStart,
    endTime: spaEnd,
    teamsAssigned: true,
    resultsSyncStatus: ResultsSyncStatus.COMPLETE,
    resultsSyncedAt: new Date('2026-04-18T18:00:00.000Z'),
  })

  const spaGreenTeamSlot = await upsertRaceTeam(prisma, {
    raceId: spaRace.id,
    teamId: SEED_IDS.teams.green,
    carClassId: lmp2.id,
  })

  for (const userId of [SEED_IDS.users.alice, SEED_IDS.users.charlie, SEED_IDS.users.frank]) {
    await upsertRegistration(prisma, {
      userId,
      raceId: spaRace.id,
      raceTeam: spaGreenTeamSlot,
      resultOutcome: RegistrationOutcome.VERIFIED,
    })
  }

  // 5c. Daytona 24hr (2026 S1) — Silver Podium + Silver Dentistry
  const daytonaStart = new Date('2026-01-17T13:00:00.000Z')
  const daytonaRace1End = new Date(daytonaStart.getTime() + 3 * HOUR_MS)
  const daytonaRace2Start = new Date(daytonaStart.getTime() + 6 * HOUR_MS)
  const daytonaRace2End = new Date(daytonaRace2Start.getTime() + 18 * HOUR_MS)

  const daytona = await upsertEvent(prisma, {
    id: SEED_IDS.events.daytonaCompleted,
    name: '[MOCK] Daytona 24hr',
    track: 'Daytona International Speedway',
    trackConfig: 'Road Course',
    startTime: daytonaStart,
    endTime: daytonaRace2End,
    durationMins: 180,
    seriesId: 400,
    seasonId: 5101,
    raceWeekNum: 5,
    description: 'THIS IS MOCK DATA. The start of the IMSA season, twice around the clock.',
    tempValue: 68,
    tempUnits: 0,
    relHumidity: 45,
    skies: 0,
    precipChance: 0,
    sportingRuleset: 'IMSA',
    carClassIds: allCarClassIds,
  })

  const daytonaRace1 = await upsertRace(prisma, {
    id: SEED_IDS.races.daytona1,
    eventId: daytona.id,
    startTime: daytonaStart,
    endTime: daytonaRace1End,
    teamsAssigned: true,
    resultsSyncStatus: ResultsSyncStatus.COMPLETE,
    resultsSyncedAt: new Date('2026-01-17T17:00:00.000Z'),
  })

  const daytonaRace2 = await upsertRace(prisma, {
    id: SEED_IDS.races.daytona2,
    eventId: daytona.id,
    startTime: daytonaRace2Start,
    endTime: daytonaRace2End,
    resultsSyncStatus: ResultsSyncStatus.SKIPPED,
  })

  const daytonaBlueTeamSlot = await upsertRaceTeam(prisma, {
    raceId: daytonaRace1.id,
    teamId: SEED_IDS.teams.blue,
    carClassId: gtp.id,
  })

  for (const reg of [
    {
      userId: SEED_IDS.users.alice,
      raceId: daytonaRace1.id,
      raceTeam: daytonaBlueTeamSlot,
      resultOutcome: RegistrationOutcome.VERIFIED,
      notes: 'GTP opener.',
    },
    {
      userId: SEED_IDS.users.bob,
      raceId: daytonaRace1.id,
      raceTeam: daytonaBlueTeamSlot,
      resultOutcome: RegistrationOutcome.VERIFIED,
      notes: 'Any prototype works.',
    },
    {
      userId: SEED_IDS.users.grace,
      raceId: daytonaRace1.id,
      raceTeam: daytonaBlueTeamSlot,
      resultOutcome: RegistrationOutcome.VERIFIED,
      notes: 'Attack mode enabled.',
    },
    {
      userId: SEED_IDS.users.charlie,
      raceId: daytonaRace2.id,
      carClassId: gtp.id,
      resultOutcome: RegistrationOutcome.DNS,
      notes: 'Double duty!',
    },
    {
      userId: SEED_IDS.users.emma,
      raceId: daytonaRace2.id,
      carClassId: lmp2.id,
      resultOutcome: RegistrationOutcome.DNS,
      notes: 'Prefer the night stint.',
    },
  ]) {
    await upsertRegistration(prisma, reg)
  }

  await upsertRegistration(prisma, {
    manualDriverId: ctx.manualDriver.id,
    raceId: daytonaRace1.id,
    carClassId: gt3.id,
  })

  // 5d. Sebring 12hr (2025) (2025 S4) — DNF / Disqualified race (HoF points only, no Trophy)
  const pastSebringStart = new Date('2025-11-15T14:00:00.000Z')
  const pastSebringEnd = new Date(pastSebringStart.getTime() + 6 * HOUR_MS)

  const pastSebring = await upsertEvent(prisma, {
    id: SEED_IDS.events.pastSebringCompleted,
    name: '[MOCK] Sebring 12hr (2025)',
    track: 'Sebring International Raceway',
    trackConfig: 'International',
    startTime: pastSebringStart,
    endTime: pastSebringEnd,
    durationMins: 360,
    seriesId: 444,
    seasonId: 5004,
    raceWeekNum: 9,
    description: "THIS IS MOCK DATA. Last year's classic (disqualified result).",
    sportingRuleset: 'IMSA',
    carClassIds: allCarClassIds,
  })

  const pastSebringRace = await upsertRace(prisma, {
    id: SEED_IDS.races.pastSebring1,
    eventId: pastSebring.id,
    startTime: pastSebringStart,
    endTime: pastSebringEnd,
    teamsAssigned: true,
    resultsSyncStatus: ResultsSyncStatus.COMPLETE,
    resultsSyncedAt: new Date('2025-11-15T21:00:00.000Z'),
  })

  const pastSebringYellowTeamSlot = await upsertRaceTeam(prisma, {
    raceId: pastSebringRace.id,
    teamId: SEED_IDS.teams.yellow,
    carClassId: gt3.id,
  })

  for (const userId of [SEED_IDS.users.bob, SEED_IDS.users.charlie, SEED_IDS.users.david]) {
    await upsertRegistration(prisma, {
      userId,
      raceId: pastSebringRace.id,
      raceTeam: pastSebringYellowTeamSlot,
      resultOutcome: RegistrationOutcome.VERIFIED,
    })
  }

  // 5e. Bathurst 12hr (2026 S3) — Backup timeslot collapse scenario (#407)
  //     Alice registered for 2 slots, raced VERIFIED in Slot 1, left Slot 2 as unused backup.
  const bathurstStart = new Date('2026-08-15T12:00:00.000Z')
  const bathurstRace1End = new Date(bathurstStart.getTime() + 12 * HOUR_MS)
  const bathurstRace2Start = new Date('2026-08-15T22:00:00.000Z')
  const bathurstRace2End = new Date(bathurstRace2Start.getTime() + 12 * HOUR_MS)

  const bathurstEvent = await upsertEvent(prisma, {
    id: SEED_IDS.events.bathurstCompleted,
    externalId: 'ir_seed_bathurst_2026',
    name: '[MOCK] Bathurst 12hr',
    track: 'Mount Panorama Circuit',
    trackConfig: 'Full Course',
    startTime: bathurstStart,
    endTime: bathurstRace2End,
    durationMins: 720,
    seriesId: 400,
    seasonId: 5103,
    raceWeekNum: 9,
    description:
      'THIS IS MOCK DATA. Multi-timeslot completed race showcasing backup slot collapsing.',
    sportingRuleset: 'NOABS',
    carClassIds: [gt3.id],
  })

  const bathurstRace1 = await upsertRace(prisma, {
    id: SEED_IDS.races.bathurst1,
    externalId: 'ir_seed_bathurst_2026_r1',
    eventId: bathurstEvent.id,
    startTime: bathurstStart,
    endTime: bathurstRace1End,
    teamsAssigned: true,
    resultsSyncStatus: ResultsSyncStatus.COMPLETE,
    resultsSyncedAt: new Date('2026-08-16T01:00:00.000Z'),
  })

  const bathurstRace2 = await upsertRace(prisma, {
    id: SEED_IDS.races.bathurst2,
    externalId: 'ir_seed_bathurst_2026_r2',
    eventId: bathurstEvent.id,
    startTime: bathurstRace2Start,
    endTime: bathurstRace2End,
    teamsAssigned: false,
    resultsSyncStatus: ResultsSyncStatus.COMPLETE,
    resultsSyncedAt: new Date('2026-08-16T11:00:00.000Z'),
  })

  const bathurstRedTeamSlot = await upsertRaceTeam(prisma, {
    raceId: bathurstRace1.id,
    teamId: SEED_IDS.teams.red,
    carClassId: gt3.id,
  })

  for (const reg of [
    {
      userId: SEED_IDS.users.alice,
      raceId: bathurstRace1.id,
      raceTeam: bathurstRedTeamSlot,
      resultOutcome: RegistrationOutcome.VERIFIED,
      notes: 'Primary timeslot stint.',
    },
    {
      userId: SEED_IDS.users.grace,
      raceId: bathurstRace1.id,
      raceTeam: bathurstRedTeamSlot,
      resultOutcome: RegistrationOutcome.VERIFIED,
      notes: null,
    },
    {
      userId: SEED_IDS.users.alice,
      raceId: bathurstRace2.id,
      carClassId: gt3.id,
      resultOutcome: RegistrationOutcome.VERIFIED, // Backup slot collapsed in My Registrations (#407)
      notes: 'Backup availability timeslot.',
    },
  ]) {
    await upsertRegistration(prisma, reg)
  }

  // 5f–5h. Multi-class / multi-tier Trophy Room races WITHOUT signed-in dev user Alice (#414)
  // 5f. Watkins Glen 6hr Classic (2026 S3, GTP) — Gold Podium + Silver Dentistry (Bob, Emma)
  const watkinsCompletedStart = new Date('2026-09-05T14:00:00.000Z')
  const watkinsCompletedEnd = new Date(watkinsCompletedStart.getTime() + 6 * HOUR_MS)

  const watkinsCompletedEvent = await upsertEvent(prisma, {
    id: SEED_IDS.events.watkinsCompleted,
    externalId: 'ir_seed_watkins_2026',
    name: '[MOCK] Watkins Glen 6hr Classic',
    track: 'Watkins Glen International',
    trackConfig: 'Boot',
    startTime: watkinsCompletedStart,
    endTime: watkinsCompletedEnd,
    durationMins: 360,
    seriesId: 444,
    seasonId: 5103,
    raceWeekNum: 12,
    description: 'THIS IS MOCK DATA. GTP Gold Podium + Silver Dentistry without Alice.',
    sportingRuleset: 'WSC2017',
    carClassIds: [gtp.id],
  })

  const watkinsCompletedRace = await upsertRace(prisma, {
    id: SEED_IDS.races.watkinsCompleted1,
    externalId: 'ir_seed_watkins_2026_r1',
    eventId: watkinsCompletedEvent.id,
    startTime: watkinsCompletedStart,
    endTime: watkinsCompletedEnd,
    teamsAssigned: true,
    resultsSyncStatus: ResultsSyncStatus.COMPLETE,
    resultsSyncedAt: new Date('2026-09-05T21:00:00.000Z'),
  })

  const watkinsYellowTeamSlot = await upsertRaceTeam(prisma, {
    raceId: watkinsCompletedRace.id,
    teamId: SEED_IDS.teams.yellow,
    carClassId: gtp.id,
  })

  for (const userId of [SEED_IDS.users.bob, SEED_IDS.users.emma]) {
    await upsertRegistration(prisma, {
      userId,
      raceId: watkinsCompletedRace.id,
      raceTeam: watkinsYellowTeamSlot,
      resultOutcome: RegistrationOutcome.VERIFIED,
    })
  }

  // 5g. Imola 4hr Endurance (2026 S3, LMP2) — Silver Podium + Gold Dentistry (Emma, Henry)
  const imolaStart = new Date('2026-07-11T14:00:00.000Z')
  const imolaEnd = new Date(imolaStart.getTime() + 4 * HOUR_MS)

  const imolaEvent = await upsertEvent(prisma, {
    id: SEED_IDS.events.imolaCompleted,
    externalId: 'ir_seed_imola_2026',
    name: '[MOCK] Imola 4hr Endurance',
    track: 'Autodromo Internazionale Enzo e Dino Ferrari',
    trackConfig: 'Grand Prix',
    startTime: imolaStart,
    endTime: imolaEnd,
    durationMins: 240,
    seriesId: 444,
    seasonId: 5103,
    raceWeekNum: 4,
    description: 'THIS IS MOCK DATA. LMP2 Silver Podium + Gold Dentistry without Alice.',
    sportingRuleset: 'DTM',
    carClassIds: [lmp2.id],
  })

  const imolaRace = await upsertRace(prisma, {
    id: SEED_IDS.races.imolaCompleted1,
    externalId: 'ir_seed_imola_2026_r1',
    eventId: imolaEvent.id,
    startTime: imolaStart,
    endTime: imolaEnd,
    teamsAssigned: true,
    resultsSyncStatus: ResultsSyncStatus.COMPLETE,
    resultsSyncedAt: new Date('2026-07-11T19:00:00.000Z'),
  })

  const imolaYellowTeamSlot = await upsertRaceTeam(prisma, {
    raceId: imolaRace.id,
    teamId: SEED_IDS.teams.yellow,
    carClassId: lmp2.id,
  })

  for (const userId of [SEED_IDS.users.emma, SEED_IDS.users.henry]) {
    await upsertRegistration(prisma, {
      userId,
      raceId: imolaRace.id,
      raceTeam: imolaYellowTeamSlot,
      resultOutcome: RegistrationOutcome.VERIFIED,
    })
  }

  // 5h. Laguna Seca 3hr Sprint (2026 S2, GT3) — Bronze Podium + Bronze Dentistry (Emma, Henry)
  const lagunaStart = new Date('2026-05-30T14:00:00.000Z')
  const lagunaEnd = new Date(lagunaStart.getTime() + 3 * HOUR_MS)

  const lagunaEvent = await upsertEvent(prisma, {
    id: SEED_IDS.events.lagunaCompleted,
    externalId: 'ir_seed_laguna_2026',
    name: '[MOCK] Laguna Seca 3hr Sprint',
    track: 'WeatherTech Raceway Laguna Seca',
    trackConfig: 'Full Course',
    startTime: lagunaStart,
    endTime: lagunaEnd,
    durationMins: 180,
    seriesId: 444,
    seasonId: 5102,
    raceWeekNum: 11,
    description: 'THIS IS MOCK DATA. GT3 Bronze Podium + Bronze Dentistry without Alice.',
    sportingRuleset: 'NONE',
    carClassIds: [gt3.id],
  })

  const lagunaRace = await upsertRace(prisma, {
    id: SEED_IDS.races.lagunaCompleted1,
    externalId: 'ir_seed_laguna_2026_r1',
    eventId: lagunaEvent.id,
    startTime: lagunaStart,
    endTime: lagunaEnd,
    teamsAssigned: true,
    resultsSyncStatus: ResultsSyncStatus.COMPLETE,
    resultsSyncedAt: new Date('2026-05-30T18:00:00.000Z'),
  })

  const lagunaYellowTeamSlot = await upsertRaceTeam(prisma, {
    raceId: lagunaRace.id,
    teamId: SEED_IDS.teams.yellow,
    carClassId: gt3.id,
  })

  for (const userId of [SEED_IDS.users.emma, SEED_IDS.users.henry]) {
    await upsertRegistration(prisma, {
      userId,
      raceId: lagunaRace.id,
      raceTeam: lagunaYellowTeamSlot,
      resultOutcome: RegistrationOutcome.VERIFIED,
    })
  }

  // 5i–5m. Recent completed races covering all remaining outcome states (#406, #407, #445):
  //        SOLO_RACE, NO_SRG_TEAMMATE, DNS (including single-signup exhausted), and Pending Sync (null).

  // 5i. Nürburgring 4hr Solo (SOLO_RACE / SOLO_ENTRY — countsForParticipation: false)
  const nurbSoloStart = dateWithTime(-5, 14, 0)
  const nurbSoloEnd = new Date(nurbSoloStart.getTime() + 4 * HOUR_MS)

  const nurbSoloEvent = await upsertEvent(prisma, {
    id: SEED_IDS.events.nurbSoloCompleted,
    externalId: 'ir_seed_nurb_solo',
    name: '[MOCK] Nürburgring 4hr Solo',
    track: 'Nürburgring Combined',
    trackConfig: '24h',
    startTime: nurbSoloStart,
    endTime: nurbSoloEnd,
    durationMins: 240,
    seriesId: 512,
    seasonId: 5204,
    raceWeekNum: 12,
    description:
      'THIS IS MOCK DATA. Solo entry (countsForParticipation: false) visible in My Registrations only.',
    sportingRuleset: 'NEC',
    carClassIds: [gt3.id],
  })

  const nurbSoloRace = await upsertRace(prisma, {
    id: SEED_IDS.races.nurbSolo1,
    externalId: 'ir_seed_nurb_solo_r1',
    eventId: nurbSoloEvent.id,
    startTime: nurbSoloStart,
    endTime: nurbSoloEnd,
    teamsAssigned: false,
    resultsSyncStatus: ResultsSyncStatus.COMPLETE,
    resultsSyncedAt: new Date(nurbSoloEnd.getTime() + HOUR_MS),
  })

  await upsertRegistration(prisma, {
    userId: SEED_IDS.users.alice,
    raceId: nurbSoloRace.id,
    carClassId: gt3.id,
    resultOutcome: RegistrationOutcome.SOLO_RACE,
    notes: 'Solo endurance stint (non-qualifying).',
  })

  // 5j. Zolder 4hr Cup (NO_SRG_TEAMMATE / INSUFFICIENT_SRG_DRIVERS — 1 SRG member + guest)
  const zolderStart = dateWithTime(-4, 14, 0)
  const zolderEnd = new Date(zolderStart.getTime() + 4 * HOUR_MS)

  const zolderEvent = await upsertEvent(prisma, {
    id: SEED_IDS.events.zolderInsufficientCompleted,
    externalId: 'ir_seed_zolder_insufficient',
    name: '[MOCK] Zolder 4hr Cup',
    track: 'Circuit Zolder',
    trackConfig: 'Grand Prix',
    startTime: zolderStart,
    endTime: zolderEnd,
    durationMins: 240,
    seriesId: 444,
    seasonId: 5204,
    raceWeekNum: 12,
    description:
      'THIS IS MOCK DATA. Team race with only 1 SRG driver + guest (countsForParticipation: false).',
    sportingRuleset: 'PMNA',
    carClassIds: [lmp2.id],
  })

  const zolderRace = await upsertRace(prisma, {
    id: SEED_IDS.races.zolderInsufficient1,
    externalId: 'ir_seed_zolder_insufficient_r1',
    eventId: zolderEvent.id,
    startTime: zolderStart,
    endTime: zolderEnd,
    teamsAssigned: true,
    resultsSyncStatus: ResultsSyncStatus.COMPLETE,
    resultsSyncedAt: new Date(zolderEnd.getTime() + HOUR_MS),
  })

  const zolderGreenTeamSlot = await upsertRaceTeam(prisma, {
    raceId: zolderRace.id,
    teamId: SEED_IDS.teams.green,
    carClassId: lmp2.id,
  })

  await upsertRegistration(prisma, {
    userId: SEED_IDS.users.alice,
    raceId: zolderRace.id,
    raceTeam: zolderGreenTeamSlot,
    resultOutcome: RegistrationOutcome.NO_SRG_TEAMMATE,
    notes: 'Paired with non-SRG guest driver.',
  })

  // 5k. Silverstone 3hr (DNS — >=2 signups, did not start; sportingRuleset: null showcases Unknown synced state)
  const silverstoneStart = dateWithTime(-3, 14, 0)
  const silverstoneEnd = new Date(silverstoneStart.getTime() + 3 * HOUR_MS)

  const silverstoneEvent = await upsertEvent(prisma, {
    id: SEED_IDS.events.silverstoneDnsCompleted,
    externalId: 'ir_seed_silverstone_dns',
    name: '[MOCK] Silverstone 3hr',
    track: 'Silverstone Circuit',
    trackConfig: 'Grand Prix',
    startTime: silverstoneStart,
    endTime: silverstoneEnd,
    durationMins: 180,
    seriesId: 444,
    seasonId: 5204,
    raceWeekNum: 12,
    description: 'THIS IS MOCK DATA. Completed event where registered drivers did not start.',
    sportingRuleset: null,
    carClassIds: [gt3.id],
  })

  const silverstoneRace = await upsertRace(prisma, {
    id: SEED_IDS.races.silverstoneDns1,
    externalId: 'ir_seed_silverstone_dns_r1',
    eventId: silverstoneEvent.id,
    startTime: silverstoneStart,
    endTime: silverstoneEnd,
    resultsSyncStatus: ResultsSyncStatus.COMPLETE,
    resultsSyncedAt: new Date(silverstoneEnd.getTime() + HOUR_MS),
  })

  for (const userId of [SEED_IDS.users.alice, SEED_IDS.users.bob]) {
    await upsertRegistration(prisma, {
      userId,
      raceId: silverstoneRace.id,
      carClassId: gt3.id,
      resultOutcome: RegistrationOutcome.DNS,
    })
  }

  // 5l. Brands Hatch 2hr (DNS — single signup, sync exhausted)
  const brandsStart = dateWithTime(-2, 14, 0)
  const brandsEnd = new Date(brandsStart.getTime() + 2 * HOUR_MS)

  const brandsEvent = await upsertEvent(prisma, {
    id: SEED_IDS.events.brandsNoTeamCompleted,
    externalId: 'ir_seed_brands_no_team',
    name: '[MOCK] Brands Hatch 2hr',
    track: 'Brands Hatch Circuit',
    trackConfig: 'Grand Prix',
    startTime: brandsStart,
    endTime: brandsEnd,
    durationMins: 120,
    seriesId: 512,
    seasonId: 5204,
    raceWeekNum: 12,
    description: 'THIS IS MOCK DATA. Single signup where no SRG team formed.',
    sportingRuleset: 'ROOKIE',
    carClassIds: [gt3.id],
  })

  const brandsRace = await upsertRace(prisma, {
    id: SEED_IDS.races.brandsNoTeam1,
    externalId: 'ir_seed_brands_no_team_r1',
    eventId: brandsEvent.id,
    startTime: brandsStart,
    endTime: brandsEnd,
    resultsSyncStatus: ResultsSyncStatus.EXHAUSTED,
    resultsLastCheckedAt: dateWithTime(-1, 16, 0),
  })

  await upsertRegistration(prisma, {
    userId: SEED_IDS.users.alice,
    raceId: brandsRace.id,
    carClassId: gt3.id,
    resultOutcome: RegistrationOutcome.DNS,
  })

  // 5m. Suzuka 4hr (Pending Sync — recently completed within the 24h sync window, resultOutcome: null)
  const currentHourStartMs = Math.floor(Date.now() / HOUR_MS) * HOUR_MS
  const suzukaPendingStart = new Date(currentHourStartMs - 6 * HOUR_MS)
  const suzukaPendingEnd = new Date(currentHourStartMs - 2 * HOUR_MS)

  const suzukaPendingEvent = await upsertEvent(prisma, {
    id: SEED_IDS.events.suzukaPendingSync,
    externalId: 'ir_seed_suzuka_pending',
    name: '[MOCK] Suzuka 4hr',
    track: 'Suzuka International Racing Course',
    trackConfig: 'Grand Prix',
    startTime: suzukaPendingStart,
    endTime: suzukaPendingEnd,
    durationMins: 240,
    seriesId: 444,
    seasonId: 5204,
    raceWeekNum: 13,
    description: 'THIS IS MOCK DATA. Recently completed race awaiting iRacing results sync.',
    sportingRuleset: 'NOTC',
    carClassIds: [gt3.id],
  })

  const suzukaPendingRace = await upsertRace(prisma, {
    id: SEED_IDS.races.suzukaPending1,
    externalId: 'ir_seed_suzuka_pending_r1',
    eventId: suzukaPendingEvent.id,
    startTime: suzukaPendingStart,
    endTime: suzukaPendingEnd,
    resultsSyncStatus: ResultsSyncStatus.PENDING,
    resultsSyncedAt: null,
    resultsLastCheckedAt: null,
  })

  for (const userId of [SEED_IDS.users.alice, SEED_IDS.users.bob]) {
    await upsertRegistration(prisma, {
      userId,
      raceId: suzukaPendingRace.id,
      carClassId: gt3.id,
      resultOutcome: null,
    })
  }

  return {
    petit: { eventId: petitEvent.id, raceId: petitRace.id, startTime: petitStart },
    spa: { eventId: spaEvent.id, raceId: spaRace.id, startTime: spaStart },
    daytona: { eventId: daytona.id, raceId: daytonaRace1.id, startTime: daytonaStart },
    pastSebring: {
      eventId: pastSebring.id,
      raceId: pastSebringRace.id,
      startTime: pastSebringStart,
    },
    bathurst: { eventId: bathurstEvent.id, raceId: bathurstRace1.id, startTime: bathurstStart },
    watkins: {
      eventId: watkinsCompletedEvent.id,
      raceId: watkinsCompletedRace.id,
      startTime: watkinsCompletedStart,
    },
    imola: { eventId: imolaEvent.id, raceId: imolaRace.id, startTime: imolaStart },
    laguna: { eventId: lagunaEvent.id, raceId: lagunaRace.id, startTime: lagunaStart },
    nurbSolo: { eventId: nurbSoloEvent.id, raceId: nurbSoloRace.id, startTime: nurbSoloStart },
    zolder: { eventId: zolderEvent.id, raceId: zolderRace.id, startTime: zolderStart },
  }
}
