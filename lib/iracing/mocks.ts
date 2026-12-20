import { createLogger } from '@/lib/logger'
import { IRACING_RACE_EVENT_TYPE } from './client'
import type {
  IRacingEvent,
  IRacingMemberInfo,
  IRacingSeriesResultSummary,
  IRacingSubsessionResult,
  SearchSeriesResultsParams,
} from './types'

const logger = createLogger('iracing')

export const MOCK_MEMBER_INFO: IRacingMemberInfo = {
  custId: 123456,
  displayName: 'Local Dev User',
  licenses: {
    sports_car: {
      categoryId: 5,
      category: 'sports_car',
      categoryName: 'Sports Car',
      licenseLevel: 19,
      safetyRating: 3.55,
      cpi: 80.5,
      irating: 2500,
      ttRating: 1350,
      mprNumRaces: 0,
      color: '0153db',
      groupName: 'Class A',
      groupId: 5,
      proPromotable: false,
      seq: 2,
      mprNumTts: 0,
    },
    formula_car: {
      categoryId: 6,
      category: 'formula_car',
      categoryName: 'Formula Car',
      licenseLevel: 10,
      safetyRating: 2.15,
      cpi: 45.2,
      irating: 1800,
      ttRating: 1300,
      mprNumRaces: 2,
      color: '00c702',
      groupName: 'Class B',
      groupId: 4,
      proPromotable: false,
      seq: 3,
      mprNumTts: 0,
    },
  },
}

// Mock license data that varies by timestamp for testing
export function getMockMemberInfo(custId: number): IRacingMemberInfo {
  const licenseVariants = [
    { groupName: 'Class A', irating: 2500, licenseLevel: 19 },
    { groupName: 'Class B', irating: 1800, licenseLevel: 13 },
    { groupName: 'Class C', irating: 1200, licenseLevel: 7 },
    { groupName: 'Class D', irating: 800, licenseLevel: 4 },
  ]

  const irating = Math.ceil(custId / 100)

  const licenseIndex = licenseVariants.findIndex((v) => irating >= v.irating)
  const variantIndex = licenseIndex !== -1 ? licenseIndex : licenseVariants.length - 1
  const variant = licenseVariants[variantIndex]

  logger.info(`Mock: custId=${custId} → ${variant.groupName} (irating=${variant.irating})`)

  return {
    ...MOCK_MEMBER_INFO,
    custId,
    displayName: `Local Dev User ${custId}`,
    licenses: {
      sports_car: {
        ...MOCK_MEMBER_INFO.licenses.sports_car,
        licenseLevel: variant.licenseLevel,
        irating: variant.irating,
        groupName: variant.groupName,
        groupId: 5 - variantIndex,
      },
      formula_car: {
        ...MOCK_MEMBER_INFO.licenses.formula_car,
        licenseLevel: variant.licenseLevel,
        irating: variant.irating,
        groupName: variant.groupName,
        groupId: 5 - variantIndex,
      },
    },
  }
}

export const MOCK_EVENTS: IRacingEvent[] = [
  {
    name: 'iRacing Bathurst 12 Hour (Mock)',
    startTime: '2026-02-07T12:00:00Z',
    endTime: '2026-02-08T00:00:00Z',
    track: 'Mount Panorama Circuit',
    trackConfig: '2.195 km Grand Prix',
    iracingTrackId: 219,
    description: 'Mock data. Set IRACING_CLIENT_ID/SECRET to sync real data.',
    races: [
      {
        startTime: '2026-02-07T12:00:00Z',
        endTime: '2026-02-08T00:00:00Z',
      },
      {
        startTime: '2026-02-07T18:00:00Z',
        endTime: '2026-02-08T06:00:00Z',
      },
    ],
    carClassIds: [],
    licenseGroup: 4,
    tempValue: 78,
    tempUnits: 0,
    relHumidity: 55,
    skies: 1,
    durationMins: 720,
    sportingRuleset: 'IMSA',
  },
]

export async function fetchMockEvents(): Promise<IRacingEvent[]> {
  return [...MOCK_EVENTS]
}

export function getMockSeriesResults(
  params: SearchSeriesResultsParams,
  begin: Date
): IRacingSeriesResultSummary[] {
  const seedNum = params.seriesId ?? Math.abs(params.teamId ?? params.custId ?? 444)
  const resolvedSeriesId = params.seriesId ?? 444
  const subsessionId = 90_000_000 + (seedNum % 10_000)
  return [
    {
      subsessionId,
      sessionId: subsessionId + 1_000_000,
      seriesId: resolvedSeriesId,
      seasonId: 5_000 + (resolvedSeriesId % 1_000),
      seriesName: 'iRacing Bathurst 12 Hour (Mock)',
      trackName: 'Mount Panorama Circuit',
      trackConfig: '2.195 km Grand Prix',
      startTime: begin.toISOString(),
      endTime: new Date(begin.getTime() + 720 * 60_000).toISOString(),
      eventStrengthOfField: 2450,
      officialSession: params.officialOnly ?? true,
      driverChanges: true,
      eventType: IRACING_RACE_EVENT_TYPE,
      raceWeekNum: 1,
      numDrivers: 42,
      eventLapsComplete: 312,
    },
  ]
}

export function getMockSubsessionResult(subsessionId: number): IRacingSubsessionResult {
  return {
    subsessionId,
    sessionId: subsessionId + 1_000_000,
    seriesId: 444,
    seasonId: 5100,
    seriesName: 'iRacing Bathurst 12 Hour (Mock)',
    sessionName: null,
    seasonName: 'iRacing Bathurst 12 Hour (Mock)',
    trackName: 'Mount Panorama Circuit',
    trackConfig: '2.195 km Grand Prix',
    startTime: '2026-02-07T12:00:00.000Z',
    endTime: '2026-02-08T00:00:00.000Z',
    officialSession: true,
    isTeamEvent: true,
    eventStrengthOfField: 2450,
    eventLapsComplete: 312,
    raceDurationMins: 720,
    carsOverall: 42,
    splitCount: 12,
    carsByClass: {
      2708: 22,
      4029: 20,
    },
    teamEntries: [
      {
        iracingTeamId: -330963,
        teamName: 'Mock Racing Blue',
        carClassId: 2708,
        carClassName: 'GT3 Class',
        carClassShortName: 'GT3',
        carId: 169,
        carName: 'Porsche 911 GT3 R (992)',
        finishPosition: 6,
        finishPositionInClass: 2,
        carsInClass: 22,
        carsOverall: 42,
        lapsComplete: 311,
        incidents: 18,
        reasonOut: 'Running',
        reasonOutId: 0,
        isDisqualified: false,
        isFinished: true,
        driverResults: [
          { custId: 123456, displayName: 'Mock Driver 1', lapsComplete: 160, incidents: 8 },
          { custId: 123457, displayName: 'Mock Driver 2', lapsComplete: 151, incidents: 10 },
          { custId: 123458, displayName: 'Mock Driver 3', lapsComplete: 0, incidents: 0 },
        ],
      },
      {
        iracingTeamId: -330964,
        teamName: 'Mock Racing Red',
        carClassId: 4029,
        carClassName: 'GTP Class',
        carClassShortName: 'GTP',
        carId: 159,
        carName: 'BMW M Hybrid V8',
        finishPosition: 7,
        finishPositionInClass: 7,
        carsInClass: 20,
        carsOverall: 42,
        lapsComplete: 310,
        incidents: 42,
        reasonOut: 'Running',
        reasonOutId: 0,
        isDisqualified: false,
        isFinished: true,
        driverResults: [
          { custId: 123459, displayName: 'Mock Driver 4', lapsComplete: 155, incidents: 20 },
          { custId: 123460, displayName: 'Mock Driver 5', lapsComplete: 155, incidents: 22 },
        ],
      },
    ],
    soloEntries: [],
  }
}
