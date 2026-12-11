import type { TrophyDriverInput } from '@/lib/trophy-utils'
import type { SerializedTrophyRaceResult } from '../TrophyRoomClient'

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * Static reference anchor used for the pre-built `PREVIEW_MOCK_TROPHY_RESULTS` export
 * (spans iRacing seasons `2025 S2` through `2026 S4`). At runtime, `buildPreviewMockResults`
 * computes timestamps relative to `serverNowIso` so Rolling 3m/6m/1y/2y, Season, Year, and
 * All-Time views are always richly populated regardless of calendar date.
 */
const DEFAULT_PREVIEW_REFERENCE_ISO = '2026-12-06T18:00:00.000Z'

const PREVIEW_VIEWER_CUST_ID = 990101

const PREVIEW_DRIVERS = {
  viewer: {
    custId: PREVIEW_VIEWER_CUST_ID,
    displayName: 'Alex Mercer',
    user: {
      id: 'preview-user-alex',
      name: 'Alex Mercer',
      image: 'https://api.dicebear.com/9.x/avataaars/svg?seed=AlexMercer',
    },
  },
  maya: {
    custId: 990102,
    displayName: 'Maya Chen',
    user: {
      id: 'preview-user-maya',
      name: 'Maya Chen',
      image: 'https://api.dicebear.com/9.x/avataaars/svg?seed=MayaChen',
    },
  },
  lucas: {
    custId: 990103,
    displayName: 'Lucas Meyer',
    user: {
      id: 'preview-user-lucas',
      name: 'Lucas Meyer',
      image: 'https://api.dicebear.com/9.x/avataaars/svg?seed=LucasMeyer',
    },
  },
  sofia: {
    custId: 990104,
    displayName: 'Sofia Rossi',
    user: {
      id: 'preview-user-sofia',
      name: 'Sofia Rossi',
      image: null,
    },
  },
  marcus: {
    custId: 990105,
    displayName: 'Marcus Webb',
    user: {
      id: 'preview-user-marcus',
      name: 'Marcus Webb',
      image: 'https://api.dicebear.com/9.x/avataaars/svg?seed=MarcusWebb',
    },
  },
  chloe: {
    custId: 990106,
    displayName: 'Chloe Novak',
    user: {
      id: 'preview-user-chloe',
      name: 'Chloe Novak',
      image: 'https://api.dicebear.com/9.x/avataaars/svg?seed=ChloeNovak',
    },
  },
  owen: {
    custId: 990107,
    displayName: 'Owen Brooks',
    user: {
      id: 'preview-user-owen',
      name: 'Owen Brooks',
      image: null,
    },
  },
  hannah: {
    custId: 990108,
    displayName: 'Hannah Park',
    user: {
      id: 'preview-user-hannah',
      name: 'Hannah Park',
      image: 'https://api.dicebear.com/9.x/avataaars/svg?seed=HannahPark',
    },
  },
  devon: {
    custId: 990109,
    displayName: 'Devon Cole',
    user: null,
  },
  elena: {
    custId: 990110,
    displayName: 'Elena Cruz',
    user: {
      id: 'preview-user-elena',
      name: 'Elena Cruz',
      image: 'https://api.dicebear.com/9.x/avataaars/svg?seed=ElenaCruz',
    },
  },
  theo: {
    custId: 990111,
    displayName: 'Theo Grant',
    user: {
      id: 'preview-user-theo',
      name: 'Theo Grant',
      image: null,
    },
  },
  nora: {
    custId: 990112,
    displayName: 'Nora Hayes',
    user: null,
  },
} as const satisfies Record<string, TrophyDriverInput>

interface PreviewRaceTemplate extends Omit<SerializedTrophyRaceResult, 'startTime'> {
  daysAgo: number
  startHourUtc: number
}

/**
 * 16 curated SRG endurance races covering every Trophy Room award combination:
 * - 3 Podium-only tiers (Gold, Silver, Bronze with >= 4x/hr incidents)
 * - 3 Dentistry-only tiers (Gold, Silver, Bronze on P5–P7 finishes)
 * - 3 Same-tier double awards (Dual Gold x2, Dual Silver, Dual Bronze)
 * - 6 Mixed-tier double awards (Gold+Silver, Gold+Bronze, Silver+Gold, Silver+Bronze, Bronze+Gold, Bronze+Silver)
 * - 5 Car classes (GT3, GTP, LMP2, GT4, PCup) across 4 SRG teams and 7 seasons
 */
const PREVIEW_RACE_TEMPLATES: readonly PreviewRaceTemplate[] = [
  // 1. Dual Gold (P1 + 1.17x/hr) — Rolling 3m
  {
    id: 'preview-petit-le-mans',
    subsessionId: 84192001,
    eventId: null,
    eventName: 'Petit Le Mans 6 Hours',
    seriesName: 'IMSA Endurance Series',
    teamName: 'SRG - Carbon',
    trackName: 'Road Atlanta',
    trackConfig: 'Full Course',
    carClassName: 'GTP',
    daysAgo: 9,
    startHourUtc: 14,
    raceDurationMins: 360,
    lapsComplete: 286,
    finishPositionInClass: 1,
    carsInClass: 18,
    strengthOfField: 2940,
    incidents: 7,
    isFinished: true,
    isDisqualified: false,
    viewerDrove: true,
    drivers: [PREVIEW_DRIVERS.viewer, PREVIEW_DRIVERS.maya, PREVIEW_DRIVERS.lucas],
  },
  // 2. Gold Podium + Silver Dentistry (P1 + 2.33x/hr) — Rolling 3m
  {
    id: 'preview-watkins-glen',
    subsessionId: 84081214,
    eventId: null,
    eventName: 'Watkins Glen 6h Classic',
    seriesName: 'IMSA Endurance Series',
    teamName: 'SRG - White',
    trackName: 'Watkins Glen International',
    trackConfig: 'Boot',
    carClassName: 'GT3',
    daysAgo: 28,
    startHourUtc: 18,
    raceDurationMins: 360,
    lapsComplete: 189,
    finishPositionInClass: 1,
    carsInClass: 24,
    strengthOfField: 2610,
    incidents: 14,
    isFinished: true,
    isDisqualified: false,
    viewerDrove: true,
    drivers: [
      PREVIEW_DRIVERS.viewer,
      PREVIEW_DRIVERS.sofia,
      PREVIEW_DRIVERS.marcus,
      PREVIEW_DRIVERS.devon,
    ],
  },
  // 3. Silver Podium + Gold Dentistry (P2 + 1.58x/hr) — Rolling 3m
  {
    id: 'preview-spa-24h',
    subsessionId: 83924510,
    eventId: null,
    eventName: 'Spa 24 Hours',
    seriesName: 'iRacing Special Events',
    teamName: 'SRG - Red',
    trackName: 'Circuit de Spa-Francorchamps',
    trackConfig: 'Grand Prix Pits',
    carClassName: 'GT3',
    daysAgo: 54,
    startHourUtc: 12,
    raceDurationMins: 1440,
    lapsComplete: 598,
    finishPositionInClass: 2,
    carsInClass: 32,
    strengthOfField: 3180,
    incidents: 38,
    isFinished: true,
    isDisqualified: false,
    viewerDrove: true,
    drivers: [
      PREVIEW_DRIVERS.viewer,
      PREVIEW_DRIVERS.maya,
      PREVIEW_DRIVERS.chloe,
      PREVIEW_DRIVERS.owen,
      PREVIEW_DRIVERS.hannah,
    ],
  },
  // 4. Gold Dentistry Only (P6 + 1.50x/hr) — Rolling 3m
  {
    id: 'preview-imola-4h',
    subsessionId: 83710422,
    eventId: null,
    eventName: 'Imola 4h',
    seriesName: 'GT Endurance VRS Series',
    teamName: 'SRG - Black',
    trackName: 'Autodromo Enzo e Dino Ferrari',
    trackConfig: 'Grand Prix',
    carClassName: 'LMP2',
    daysAgo: 79,
    startHourUtc: 15,
    raceDurationMins: 240,
    lapsComplete: 142,
    finishPositionInClass: 6,
    carsInClass: 16,
    strengthOfField: 2420,
    incidents: 6,
    isFinished: true,
    isDisqualified: false,
    viewerDrove: false,
    drivers: [PREVIEW_DRIVERS.lucas, PREVIEW_DRIVERS.elena, PREVIEW_DRIVERS.theo],
  },
  // 5. Gold Podium + Bronze Dentistry (P1 + 3.50x/hr) — Rolling 6m
  {
    id: 'preview-suzuka-10h',
    subsessionId: 83498115,
    eventId: null,
    eventName: 'Suzuka 10 Hours',
    seriesName: 'iRacing Special Events',
    teamName: 'SRG - Carbon',
    trackName: 'Suzuka International Racing Course',
    trackConfig: 'Grand Prix',
    carClassName: 'GT3',
    daysAgo: 104,
    startHourUtc: 13,
    raceDurationMins: 600,
    lapsComplete: 274,
    finishPositionInClass: 1,
    carsInClass: 28,
    strengthOfField: 2850,
    incidents: 35,
    isFinished: true,
    isDisqualified: false,
    viewerDrove: true,
    drivers: [
      PREVIEW_DRIVERS.viewer,
      PREVIEW_DRIVERS.marcus,
      PREVIEW_DRIVERS.hannah,
      PREVIEW_DRIVERS.nora,
    ],
  },
  // 6. Dual Silver (P2 + 2.50x/hr) — Rolling 6m
  {
    id: 'preview-road-america-4h',
    subsessionId: 83145890,
    eventId: null,
    eventName: 'IMSA Endurance Series — Road America 4h',
    seriesName: 'IMSA Endurance Series',
    teamName: 'SRG - White',
    trackName: 'Road America',
    trackConfig: 'Full Course',
    carClassName: 'GTP',
    daysAgo: 136,
    startHourUtc: 17,
    raceDurationMins: 240,
    lapsComplete: 124,
    finishPositionInClass: 2,
    carsInClass: 14,
    strengthOfField: 2530,
    incidents: 10,
    isFinished: true,
    isDisqualified: false,
    viewerDrove: false,
    drivers: [PREVIEW_DRIVERS.maya, PREVIEW_DRIVERS.chloe],
  },
  // 7. Gold Podium Only (P1 + 5.50x/hr) — Rolling 6m
  {
    id: 'preview-nec-4h',
    subsessionId: 82880312,
    eventId: null,
    eventName: 'Nürburgring Endurance Championship 4h',
    seriesName: 'Nürburgring Endurance Championship',
    teamName: 'SRG - Red',
    trackName: 'Nürburgring Combined',
    trackConfig: 'Gesamtstrecke VLN',
    carClassName: 'GT4',
    daysAgo: 168,
    startHourUtc: 13,
    raceDurationMins: 240,
    lapsComplete: 27,
    finishPositionInClass: 1,
    carsInClass: 22,
    strengthOfField: 2380,
    incidents: 22,
    isFinished: true,
    isDisqualified: false,
    viewerDrove: true,
    drivers: [PREVIEW_DRIVERS.viewer, PREVIEW_DRIVERS.sofia, PREVIEW_DRIVERS.owen],
  },
  // 8. Bronze Podium + Gold Dentistry (P3 + 1.50x/hr) — Rolling 1y
  {
    id: 'preview-le-mans-6h',
    subsessionId: 82510444,
    eventId: null,
    eventName: 'Global Endurance Tour — Le Mans 6h',
    seriesName: 'Global Endurance Tour',
    teamName: 'SRG - Carbon',
    trackName: 'Circuit des 24 Heures du Mans',
    trackConfig: '24 Heures du Mans',
    carClassName: 'LMP2',
    daysAgo: 198,
    startHourUtc: 14,
    raceDurationMins: 360,
    lapsComplete: 102,
    finishPositionInClass: 3,
    carsInClass: 20,
    strengthOfField: 2790,
    incidents: 9,
    isFinished: true,
    isDisqualified: false,
    viewerDrove: true,
    drivers: [PREVIEW_DRIVERS.viewer, PREVIEW_DRIVERS.lucas, PREVIEW_DRIVERS.elena],
  },
  // 9. Silver Podium + Bronze Dentistry (P2 + 3.50x/hr) — Rolling 1y
  {
    id: 'preview-sebring-12h',
    subsessionId: 82198301,
    eventId: null,
    eventName: 'Sebring 12 Hours',
    seriesName: 'iRacing Special Events',
    teamName: 'SRG - White',
    trackName: 'Sebring International Raceway',
    trackConfig: 'International',
    carClassName: 'GT3',
    daysAgo: 232,
    startHourUtc: 12,
    raceDurationMins: 720,
    lapsComplete: 342,
    finishPositionInClass: 2,
    carsInClass: 30,
    strengthOfField: 3050,
    incidents: 42,
    isFinished: true,
    isDisqualified: false,
    viewerDrove: false,
    drivers: [
      PREVIEW_DRIVERS.maya,
      PREVIEW_DRIVERS.marcus,
      PREVIEW_DRIVERS.theo,
      PREVIEW_DRIVERS.devon,
    ],
  },
  // 10. Silver Dentistry Only (P5 + 2.50x/hr) — Rolling 1y
  {
    id: 'preview-silverstone-4h',
    subsessionId: 81862119,
    eventId: null,
    eventName: 'Silverstone 4h',
    seriesName: 'GT Endurance VRS Series',
    teamName: 'SRG - Black',
    trackName: 'Silverstone Circuit',
    trackConfig: 'Grand Prix',
    carClassName: 'PCup',
    daysAgo: 268,
    startHourUtc: 16,
    raceDurationMins: 240,
    lapsComplete: 116,
    finishPositionInClass: 5,
    carsInClass: 19,
    strengthOfField: 2260,
    incidents: 10,
    isFinished: true,
    isDisqualified: false,
    viewerDrove: true,
    drivers: [PREVIEW_DRIVERS.viewer, PREVIEW_DRIVERS.chloe],
  },
  // 11. Dual Gold (P1 + 1.42x/hr) — Rolling 1y
  {
    id: 'preview-daytona-24h',
    subsessionId: 81492775,
    eventId: null,
    eventName: 'Daytona 24 Hours',
    seriesName: 'iRacing Special Events',
    teamName: 'SRG - Carbon',
    trackName: 'Daytona International Speedway',
    trackConfig: 'Road Course',
    carClassName: 'GTP',
    daysAgo: 305,
    startHourUtc: 12,
    raceDurationMins: 1440,
    lapsComplete: 762,
    finishPositionInClass: 1,
    carsInClass: 26,
    strengthOfField: 3340,
    incidents: 34,
    isFinished: true,
    isDisqualified: false,
    viewerDrove: true,
    drivers: [
      PREVIEW_DRIVERS.viewer,
      PREVIEW_DRIVERS.maya,
      PREVIEW_DRIVERS.lucas,
      PREVIEW_DRIVERS.sofia,
      PREVIEW_DRIVERS.hannah,
    ],
  },
  // 12. Bronze Podium + Silver Dentistry (P3 + 2.50x/hr) — Rolling 1y
  {
    id: 'preview-bathurst-12h',
    subsessionId: 81024880,
    eventId: null,
    eventName: 'Bathurst 12 Hours',
    seriesName: 'iRacing Special Events',
    teamName: 'SRG - Red',
    trackName: 'Mount Panorama Circuit',
    trackConfig: null,
    carClassName: 'GT3',
    daysAgo: 344,
    startHourUtc: 12,
    raceDurationMins: 720,
    lapsComplete: 318,
    finishPositionInClass: 3,
    carsInClass: 25,
    strengthOfField: 2890,
    incidents: 30,
    isFinished: true,
    isDisqualified: false,
    viewerDrove: false,
    drivers: [
      PREVIEW_DRIVERS.marcus,
      PREVIEW_DRIVERS.chloe,
      PREVIEW_DRIVERS.owen,
      PREVIEW_DRIVERS.elena,
    ],
  },
  // 13. Silver Podium Only (P2 + 5.33x/hr) — Rolling 2y / All-Time
  {
    id: 'preview-monza-3h',
    subsessionId: 80551902,
    eventId: null,
    eventName: 'Monza 3h',
    seriesName: 'GT Endurance VRS Series',
    teamName: 'SRG - Black',
    trackName: 'Autodromo Nazionale Monza',
    trackConfig: 'Grand Prix',
    carClassName: 'GT3',
    daysAgo: 388,
    startHourUtc: 15,
    raceDurationMins: 180,
    lapsComplete: 104,
    finishPositionInClass: 2,
    carsInClass: 24,
    strengthOfField: 2470,
    incidents: 16,
    isFinished: true,
    isDisqualified: false,
    viewerDrove: false,
    drivers: [PREVIEW_DRIVERS.lucas, PREVIEW_DRIVERS.hannah],
  },
  // 14. Bronze Dentistry Only (P7 + 3.50x/hr) — Rolling 2y / All-Time
  {
    id: 'preview-fuji-6h',
    subsessionId: 80118403,
    eventId: null,
    eventName: 'Fuji 6h',
    seriesName: 'Global Endurance Tour',
    teamName: 'SRG - White',
    trackName: 'Fuji International Speedway',
    trackConfig: 'Grand Prix',
    carClassName: 'LMP2',
    daysAgo: 436,
    startHourUtc: 14,
    raceDurationMins: 360,
    lapsComplete: 212,
    finishPositionInClass: 7,
    carsInClass: 18,
    strengthOfField: 2310,
    incidents: 21,
    isFinished: true,
    isDisqualified: false,
    viewerDrove: false,
    drivers: [PREVIEW_DRIVERS.sofia, PREVIEW_DRIVERS.elena, PREVIEW_DRIVERS.nora],
  },
  // 15. Dual Bronze (P3 + 3.33x/hr) — Rolling 2y / All-Time
  {
    id: 'preview-interlagos-6h',
    subsessionId: 79642019,
    eventId: null,
    eventName: 'Interlagos 6h',
    seriesName: 'IMSA Endurance Series',
    teamName: 'SRG - Red',
    trackName: 'Autódromo José Carlos Pace',
    trackConfig: 'Grand Prix',
    carClassName: 'GT4',
    daysAgo: 488,
    startHourUtc: 17,
    raceDurationMins: 360,
    lapsComplete: 218,
    finishPositionInClass: 3,
    carsInClass: 21,
    strengthOfField: 2190,
    incidents: 20,
    isFinished: true,
    isDisqualified: false,
    viewerDrove: true,
    drivers: [PREVIEW_DRIVERS.viewer, PREVIEW_DRIVERS.owen, PREVIEW_DRIVERS.theo],
  },
  // 16. Bronze Podium Only (P3 + 5.00x/hr) — Rolling 2y / All-Time
  {
    id: 'preview-laguna-seca-3h',
    subsessionId: 79184560,
    eventId: null,
    eventName: 'Laguna Seca 3h',
    seriesName: 'Porsche Cup Endurance',
    teamName: 'SRG - Black',
    trackName: 'WeatherTech Raceway Laguna Seca',
    trackConfig: 'Full Course',
    carClassName: 'PCup',
    daysAgo: 542,
    startHourUtc: 18,
    raceDurationMins: 180,
    lapsComplete: 118,
    finishPositionInClass: 3,
    carsInClass: 17,
    strengthOfField: 2140,
    incidents: 15,
    isFinished: true,
    isDisqualified: false,
    viewerDrove: false,
    drivers: [PREVIEW_DRIVERS.marcus, PREVIEW_DRIVERS.devon],
  },
]

function computeRelativeRaceIso(
  referenceDate: Date,
  daysAgo: number,
  startHourUtc: number
): string {
  const safeRef = Number.isFinite(referenceDate.getTime())
    ? referenceDate
    : new Date(DEFAULT_PREVIEW_REFERENCE_ISO)
  const target = new Date(safeRef.getTime() - daysAgo * DAY_MS)
  return new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), target.getUTCDate(), startHourUtc, 0, 0)
  ).toISOString()
}

function mapPreviewDrivers(
  drivers: readonly TrophyDriverInput[],
  viewerCustomerId: number | null
): TrophyDriverInput[] {
  const hasViewerCustId = typeof viewerCustomerId === 'number' && Number.isFinite(viewerCustomerId)

  return drivers.map((driver) => {
    if (!hasViewerCustId) {
      return driver
    }
    if (driver.custId === PREVIEW_VIEWER_CUST_ID) {
      return {
        ...driver,
        custId: viewerCustomerId,
      }
    }
    if (driver.custId === viewerCustomerId) {
      // Prevent accidental viewer chip highlight / My Trophies collision on non-viewer mock races.
      return {
        ...driver,
        custId: driver.custId + 1000,
      }
    }
    return driver
  })
}

export const PREVIEW_MOCK_RACE_COUNT = PREVIEW_RACE_TEMPLATES.length

/**
 * Builds the 16-race SRG Trophy Room preview showcase dataset anchored deterministically
 * relative to `now` (and mapping the viewer's `custId` onto `viewerDrove: true` entries
 * so `My Trophies` and viewer chip highlights showcase seamlessly).
 */
export function buildPreviewMockResults(
  now: Date | string = DEFAULT_PREVIEW_REFERENCE_ISO,
  viewerCustomerId: number | null = null
): SerializedTrophyRaceResult[] {
  const referenceDate = now instanceof Date ? now : new Date(now)

  return PREVIEW_RACE_TEMPLATES.map(({ daysAgo, startHourUtc, drivers, ...race }) => ({
    ...race,
    startTime: computeRelativeRaceIso(referenceDate, daysAgo, startHourUtc),
    drivers: mapPreviewDrivers(drivers, viewerCustomerId),
  }))
}

export const PREVIEW_MOCK_TROPHY_RESULTS: readonly SerializedTrophyRaceResult[] =
  buildPreviewMockResults(DEFAULT_PREVIEW_REFERENCE_ISO)
