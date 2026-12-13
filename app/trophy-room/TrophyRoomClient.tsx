'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  AlertCircle,
  Award,
  ChevronDown,
  Database,
  HelpCircle,
  LayoutGrid,
  List,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  User,
  Wrench,
  X,
} from 'lucide-react'
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import ResultsTimeframeFilters from '@/components/ResultsTimeframeFilters'
import Tooltip from '@/components/Tooltip'
import {
  buildResultsTimeframeHref,
  matchesResultsTimeframe,
  resolveResultsTimeframeFilter,
} from '@/lib/results-timeframe-utils'
import {
  DEFAULT_CLUBHOUSE_CURATION,
  DEFAULT_CLUBHOUSE_DUAL_LAYOUT,
  DEFAULT_CLUBHOUSE_JITTER,
  DEFAULT_CLUBHOUSE_LABELS,
  DEFAULT_CLUBHOUSE_PLAQUE_LAYOUT,
  DEFAULT_CLUBHOUSE_SIZE_METRIC,
  DEFAULT_TROPHY_BORDER_STYLE,
  DEFAULT_TROPHY_ICON_STYLE,
  DEFAULT_TROPHY_PLAQUES_SPECIALS,
  DEFAULT_TROPHY_ROOM_FILTERS,
  DEFAULT_TROPHY_SURFACE_STYLE,
  TROPHY_BORDER_STYLE_OPTIONS,
  TROPHY_CLUBHOUSE_CURATION_OPTIONS,
  TROPHY_CLUBHOUSE_DUAL_OPTIONS,
  TROPHY_CLUBHOUSE_JITTER_OPTIONS,
  TROPHY_CLUBHOUSE_LABELS_OPTIONS,
  TROPHY_CLUBHOUSE_PLAQUE_OPTIONS,
  TROPHY_CLUBHOUSE_SIZE_OPTIONS,
  TROPHY_ICON_STYLE_OPTIONS,
  TROPHY_PLAQUES_SPECIALS_OPTIONS,
  TROPHY_ROOM_VIEW_OPTIONS,
  TROPHY_SURFACE_STYLE_OPTIONS,
  TROPHY_TIER_OPTIONS,
  TROPHY_TYPE_OPTIONS,
  applyTrophyDisplayItemFilters,
  parseClubhouseCurationParam,
  parseClubhouseDualLayoutParam,
  parseClubhouseJitterParam,
  parseClubhouseLabelsParam,
  parseClubhousePlaqueLayoutParam,
  parseClubhouseSizeMetricParam,
  parseTrophyBorderStyleParam,
  parseTrophyIconStyleParam,
  parseTrophyPlaquesSpecialsParam,
  parseTrophyRoomFilters,
  parseTrophySurfaceStyleParam,
  toTrophyRoomQueryParams,
  type TrophyBorderStyle,
  type TrophyClubhouseCuration,
  type TrophyClubhouseDualLayout,
  type TrophyClubhouseJitter,
  type TrophyClubhouseLabels,
  type TrophyClubhousePlaqueLayout,
  type TrophyClubhouseSizeMetric,
  type TrophyIconStyle,
  type TrophyPlaquesSpecialsLayout,
  type TrophyRoomFilterState,
  type TrophyRoomRawSearchParams,
  type TrophyRoomTierFilter,
  type TrophyRoomTimeframeSelection,
  type TrophyRoomTypeFilter,
  type TrophyRoomViewMode,
  type TrophySurfaceStyle,
} from '@/lib/trophy-room-filters'
import {
  DENTISTRY_AWARD_EXPLANATION,
  DENTISTRY_THRESHOLDS,
  buildTrophyDisplayItems,
  computeTeamTrophyTotals,
  expandTrophyCards,
  type TrophyDisplayItem,
  type TrophyRaceResultInput,
} from '@/lib/trophy-utils'
import { DentistryAwardEmblem, PodiumTrophyEmblem } from './TrophyEmblems'
import ClubhouseWallView from './views/ClubhouseWallView'
import HeritageWallView from './views/HeritageWallView'
import MetallicPlaquesView from './views/MetallicPlaquesView'
import { PREVIEW_MOCK_RACE_COUNT, buildPreviewMockResults } from './views/previewMockData'
import TrophyRoomTour, {
  getServerTrophyRoomTourSeen,
  markTrophyRoomTourSeen,
  readTrophyRoomTourSeen,
  subscribeTrophyRoomTourSeen,
} from './views/TrophyRoomTour'
import TrophySpotlightModal from './views/TrophySpotlightModal'
import styles from './trophy-room.module.css'

export interface SerializedTrophyRaceResult extends Omit<TrophyRaceResultInput, 'startTime'> {
  startTime: string
}

interface TrophyRoomClientProps {
  results: readonly SerializedTrophyRaceResult[]
  viewerTimeZone: string
  viewerCustomerId?: number | null
  isAdmin?: boolean
  rawSearchParams: TrophyRoomRawSearchParams
  serverNowIso: string
  defaultUseSampleData?: boolean
}

interface ClubhouseViewOptions {
  sizeMetric: TrophyClubhouseSizeMetric
  dualLayout: TrophyClubhouseDualLayout
  curation: TrophyClubhouseCuration
  plaqueLayout: TrophyClubhousePlaqueLayout
  jitter: TrophyClubhouseJitter
  labels: TrophyClubhouseLabels
}

interface PlaquesViewOptions {
  iconStyle: TrophyIconStyle
  borderStyle: TrophyBorderStyle
  surfaceStyle: TrophySurfaceStyle
  specialsLayout: TrophyPlaquesSpecialsLayout
}

interface WallViewOptions {
  iconStyle: TrophyIconStyle
  borderStyle: TrophyBorderStyle
  surfaceStyle: TrophySurfaceStyle
  specialsLayout: TrophyPlaquesSpecialsLayout
}

interface StoredViewOptionsByView {
  clubhouse: ClubhouseViewOptions
  plaques: PlaquesViewOptions
  wall: WallViewOptions
}

interface PartialViewOptionsByView {
  clubhouse?: Partial<ClubhouseViewOptions>
  plaques?: Partial<PlaquesViewOptions>
  wall?: Partial<WallViewOptions>
}

const DEFAULT_CLUBHOUSE_OPTIONS: ClubhouseViewOptions = Object.freeze({
  sizeMetric: DEFAULT_CLUBHOUSE_SIZE_METRIC,
  dualLayout: DEFAULT_CLUBHOUSE_DUAL_LAYOUT,
  curation: DEFAULT_CLUBHOUSE_CURATION,
  plaqueLayout: DEFAULT_CLUBHOUSE_PLAQUE_LAYOUT,
  jitter: DEFAULT_CLUBHOUSE_JITTER,
  labels: DEFAULT_CLUBHOUSE_LABELS,
})

const DEFAULT_PLAQUES_OPTIONS: PlaquesViewOptions = Object.freeze({
  iconStyle: DEFAULT_TROPHY_ICON_STYLE,
  borderStyle: DEFAULT_TROPHY_BORDER_STYLE,
  surfaceStyle: DEFAULT_TROPHY_SURFACE_STYLE,
  specialsLayout: DEFAULT_TROPHY_PLAQUES_SPECIALS,
})

const DEFAULT_WALL_OPTIONS: WallViewOptions = Object.freeze({
  iconStyle: DEFAULT_TROPHY_ICON_STYLE,
  borderStyle: DEFAULT_TROPHY_BORDER_STYLE,
  surfaceStyle: DEFAULT_TROPHY_SURFACE_STYLE,
  specialsLayout: DEFAULT_TROPHY_PLAQUES_SPECIALS,
})

const DEFAULT_VIEW_OPTIONS_BY_VIEW: StoredViewOptionsByView = Object.freeze({
  clubhouse: DEFAULT_CLUBHOUSE_OPTIONS,
  plaques: DEFAULT_PLAQUES_OPTIONS,
  wall: DEFAULT_WALL_OPTIONS,
})

const SEARCH_DEBOUNCE_MS = 250
const VIEW_PREFERENCE_STORAGE_KEY = 'srg:trophy-room:view'
const VIEW_OPTIONS_STORAGE_KEY = 'srg:trophy-room:view-options:v1'

const VIEW_OPTION_TOOLTIPS: Record<TrophyRoomViewMode, string> = {
  plaques: 'Engraved metallic award plaques grouped by season.',
  wall: 'Compact heritage list organized by season with optional hero banner.',
  clubhouse:
    'Weathered 2D racing clubhouse wall with realistic trophies & plaques scaled by event size.',
}

const VIEW_TITLES: Record<TrophyRoomViewMode, string> = {
  plaques: 'Metallic Plaques',
  wall: 'Heritage Wall',
  clubhouse: 'Clubhouse Wall',
}

const CLUBHOUSE_SIZE_TOOLTIPS: Record<TrophyClubhouseSizeMetric, string> = {
  'all-splits':
    'Scales trophy size by total cars across all splits (uses synced iRacing split counts, falling back to estimates for older results).',
  overall: 'Scales trophy size by the total cars competing in our split (all classes combined).',
  'in-class': 'Scales trophy size strictly by the number of cars in our car class.',
}

const CLUBHOUSE_DUAL_TOOLTIPS: Record<TrophyClubhouseDualLayout, string> = {
  'paired-full':
    'Shows both a full-sized Podium trophy and a full-sized Dentistry trophy side-by-side on the same shelf.',
  'own-shelf':
    'Displays Podium trophies on upper oak shelves and gives Clean Driving (Dentistry) awards their own shelf below.',
}

const CLUBHOUSE_CURATION_TOOLTIPS: Record<TrophyClubhouseCuration, string> = {
  curated:
    'Curates a realistic 16-award clubhouse wall mixing Crown Jewels, plaques, and small shop cups without repeating styles.',
  shuffle: 'Randomly restocks the shelves with a fresh 16-award mix (optionally pinning specials).',
  bays: 'Paginates your full trophy collection into browsable 16-award wall bays.',
  all: 'Stacks every matching award onto as many shelves as needed.',
}

const CLUBHOUSE_PLAQUE_TOOLTIPS: Record<TrophyClubhousePlaqueLayout, string> = {
  'nailed-above':
    'All plaques are nailed directly to the cinderblock wall above each oak trophy shelf — only trophies sit on the wood.',
  mixed:
    'Nailed wall plaques hang right behind each shelf bay between trophies, alongside freestanding plaques on the wood.',
  'top-and-shelf':
    'Classic nailed wall-mount plaque row at the top plus freestanding easel and crystal plaques mixed onto every shelf below.',
  alternating:
    'Alternates dedicated cinderblock wall-mount plaque rows between heavy oak trophy shelves.',
}

const CLUBHOUSE_JITTER_TOOLTIPS: Record<TrophyClubhouseJitter, string> = {
  none: 'Ruler-straight spacing, level nails, and uniform shelf alignment (zero jitter).',
  subtle: 'Gentle hand-placed horizontal spacing, slight nail-height stagger, and soft tilt.',
  'lived-in':
    'Authentic clubhouse scatter — varied gaps between trophies, uneven nail heights, subtle plank depth, and casual crooked hangs.',
  chaotic:
    'Heavy packed-garage scatter with wider spacing swings, bolder nail-height steps, and livelier angles.',
}

const CLUBHOUSE_LABELS_TOOLTIPS: Record<TrophyClubhouseLabels, string> = {
  hover:
    'Clean uncluttered clubhouse wall — hover or focus any trophy or plaque to see quick details, and click to open the full breakdown.',
  minimal:
    'Shows compact event nameplates below each award while keeping top tags and shelf headers hidden.',
  detailed:
    'Shows all shelf headers, event grid-size tags, dual-award ribbons, and permanent nameplates.',
}

const ICON_STYLE_TOOLTIPS: Record<TrophyIconStyle, string> = {
  ornate:
    'Tier-differentiated ornate trophy & dentistry icons (laurel/crown accents on higher tiers).',
  standard: 'Uniform clean icons across Gold, Silver, and Bronze.',
}

const BORDER_STYLE_TOOLTIPS: Record<TrophyBorderStyle, string> = {
  ornate: 'Richer metallic framing, corner details, and tier accent glow.',
  standard: 'Cleaner uniform borders and subtle card framing.',
}

const SURFACE_STYLE_TOOLTIPS: Record<TrophySurfaceStyle, string> = {
  gradient: 'Rich metallic radial glow across page and plaques.',
  subtle: 'Softer, toned-down ambient sheen.',
  solid: 'Flat dark slate surface without background gradients.',
  carbon: 'Matte brushed carbon-fiber texture.',
}

const SPECIALS_LAYOUT_TOOLTIPS: Record<TrophyPlaquesSpecialsLayout, string> = {
  'hero-wide': 'Spotlight banner for the top special event plus wide plaques for other specials.',
  wide: 'Wide 2-column plaques for major endurance specials (no top hero banner).',
  hero: 'Top spotlight hero banner for the premier event, standard plaques below.',
  none: 'Uniform grid of standard plaques for all events.',
}

const PAGE_SURFACE_CLASSES: Record<TrophySurfaceStyle, string> = {
  gradient: '',
  subtle: styles.surfaceSubtle,
  solid: styles.surfaceSolid,
  carbon: styles.surfaceCarbon,
}

function subscribeViewPreference(callback: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const onStorage = (event: StorageEvent) => {
    if (event.key === VIEW_PREFERENCE_STORAGE_KEY) {
      callback()
    }
  }
  window.addEventListener('storage', onStorage)
  return () => window.removeEventListener('storage', onStorage)
}

function getStoredViewPreferenceSnapshot(): TrophyRoomViewMode | null {
  try {
    const stored = window.localStorage.getItem(VIEW_PREFERENCE_STORAGE_KEY)
    return stored === 'plaques' || stored === 'wall' || stored === 'clubhouse' ? stored : null
  } catch {
    return null
  }
}

function getServerViewPreferenceSnapshot(): TrophyRoomViewMode | null {
  return null
}

const viewOptionsListeners = new Set<() => void>()
let cachedViewOptionsRaw: string | null = null
let cachedViewOptionsSnapshot: StoredViewOptionsByView = DEFAULT_VIEW_OPTIONS_BY_VIEW

function subscribeViewOptions(callback: () => void): () => void {
  viewOptionsListeners.add(callback)
  if (typeof window === 'undefined') {
    return () => {
      viewOptionsListeners.delete(callback)
    }
  }
  const onStorage = (event: StorageEvent) => {
    if (event.key === VIEW_OPTIONS_STORAGE_KEY || event.key === null) {
      callback()
    }
  }
  window.addEventListener('storage', onStorage)
  return () => {
    viewOptionsListeners.delete(callback)
    window.removeEventListener('storage', onStorage)
  }
}

function parseStoredViewOptionsJson(raw: string): StoredViewOptionsByView {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    const rawClubhouse =
      parsed && typeof parsed.clubhouse === 'object' && parsed.clubhouse !== null
        ? (parsed.clubhouse as Record<string, unknown>)
        : {}
    const rawPlaques =
      parsed && typeof parsed.plaques === 'object' && parsed.plaques !== null
        ? (parsed.plaques as Record<string, unknown>)
        : {}
    const rawWall =
      parsed && typeof parsed.wall === 'object' && parsed.wall !== null
        ? (parsed.wall as Record<string, unknown>)
        : {}

    const asStr = (val: unknown): string | undefined => (typeof val === 'string' ? val : undefined)
    const wallSpecialsRaw = parseTrophyPlaquesSpecialsParam(asStr(rawWall.specialsLayout))

    return {
      clubhouse: {
        sizeMetric: parseClubhouseSizeMetricParam(asStr(rawClubhouse.sizeMetric)),
        dualLayout: parseClubhouseDualLayoutParam(asStr(rawClubhouse.dualLayout)),
        curation: parseClubhouseCurationParam(asStr(rawClubhouse.curation)),
        plaqueLayout: parseClubhousePlaqueLayoutParam(asStr(rawClubhouse.plaqueLayout)),
        jitter: parseClubhouseJitterParam(asStr(rawClubhouse.jitter)),
        labels: parseClubhouseLabelsParam(asStr(rawClubhouse.labels)),
      },
      plaques: {
        iconStyle: parseTrophyIconStyleParam(asStr(rawPlaques.iconStyle)),
        borderStyle: parseTrophyBorderStyleParam(asStr(rawPlaques.borderStyle)),
        surfaceStyle: parseTrophySurfaceStyleParam(asStr(rawPlaques.surfaceStyle)),
        specialsLayout: parseTrophyPlaquesSpecialsParam(asStr(rawPlaques.specialsLayout)),
      },
      wall: {
        iconStyle: parseTrophyIconStyleParam(asStr(rawWall.iconStyle)),
        borderStyle: parseTrophyBorderStyleParam(asStr(rawWall.borderStyle)),
        surfaceStyle: parseTrophySurfaceStyleParam(asStr(rawWall.surfaceStyle)),
        specialsLayout: wallSpecialsRaw === 'none' || wallSpecialsRaw === 'wide' ? 'none' : 'hero',
      },
    }
  } catch {
    return DEFAULT_VIEW_OPTIONS_BY_VIEW
  }
}

function getStoredViewOptionsSnapshot(): StoredViewOptionsByView {
  try {
    const raw = window.localStorage.getItem(VIEW_OPTIONS_STORAGE_KEY)
    if (!raw) {
      cachedViewOptionsRaw = null
      cachedViewOptionsSnapshot = DEFAULT_VIEW_OPTIONS_BY_VIEW
      return DEFAULT_VIEW_OPTIONS_BY_VIEW
    }
    if (raw === cachedViewOptionsRaw) {
      return cachedViewOptionsSnapshot
    }
    cachedViewOptionsRaw = raw
    cachedViewOptionsSnapshot = parseStoredViewOptionsJson(raw)
    return cachedViewOptionsSnapshot
  } catch {
    return DEFAULT_VIEW_OPTIONS_BY_VIEW
  }
}

function getServerViewOptionsSnapshot(): StoredViewOptionsByView {
  return DEFAULT_VIEW_OPTIONS_BY_VIEW
}

function writeStoredViewOptions(next: StoredViewOptionsByView): void {
  try {
    const serialized = JSON.stringify(next)
    cachedViewOptionsRaw = serialized
    cachedViewOptionsSnapshot = next
    window.localStorage.setItem(VIEW_OPTIONS_STORAGE_KEY, serialized)
  } catch {
    // Ignore storage errors (e.g. private browsing quota)
  }
  for (const listener of viewOptionsListeners) {
    listener()
  }
}

function parseSampleQueryParam(raw: string | string[] | undefined): boolean | null {
  const value = Array.isArray(raw) ? raw[0] : raw
  if (typeof value !== 'string') {
    return null
  }
  const normalized = value.trim().toLowerCase()
  if (
    normalized === '0' ||
    normalized === 'false' ||
    normalized === 'no' ||
    normalized === 'off' ||
    normalized === 'live'
  ) {
    return false
  }
  if (
    normalized === '1' ||
    normalized === 'true' ||
    normalized === 'yes' ||
    normalized === 'on' ||
    normalized === 'sample'
  ) {
    return true
  }
  return null
}

function hasExplicitParam(raw: string | string[] | undefined): boolean {
  const value = Array.isArray(raw) ? raw[0] : raw
  return typeof value === 'string' && value.trim().length > 0
}

function extractUrlViewOverrides(
  rawSearchParams: TrophyRoomRawSearchParams,
  parsed: TrophyRoomFilterState
): PartialViewOptionsByView {
  const overrides: PartialViewOptionsByView = {}

  const clubhouse: Partial<ClubhouseViewOptions> = {}
  if (hasExplicitParam(rawSearchParams.size)) clubhouse.sizeMetric = parsed.clubhouseSizeMetric
  if (hasExplicitParam(rawSearchParams.dual)) clubhouse.dualLayout = parsed.clubhouseDualLayout
  if (hasExplicitParam(rawSearchParams.shelf)) clubhouse.curation = parsed.clubhouseCuration
  if (hasExplicitParam(rawSearchParams.plaques))
    clubhouse.plaqueLayout = parsed.clubhousePlaqueLayout
  if (hasExplicitParam(rawSearchParams.jitter)) clubhouse.jitter = parsed.clubhouseJitter
  if (hasExplicitParam(rawSearchParams.labels)) clubhouse.labels = parsed.clubhouseLabels
  if (Object.keys(clubhouse).length > 0) overrides.clubhouse = clubhouse

  const styleOverrides: Partial<PlaquesViewOptions> = {}
  if (hasExplicitParam(rawSearchParams.icon)) styleOverrides.iconStyle = parsed.iconStyle
  if (hasExplicitParam(rawSearchParams.border)) styleOverrides.borderStyle = parsed.borderStyle
  if (hasExplicitParam(rawSearchParams.surface)) styleOverrides.surfaceStyle = parsed.surfaceStyle
  if (hasExplicitParam(rawSearchParams.specials)) {
    styleOverrides.specialsLayout = parsed.specialsLayout
  }
  if (Object.keys(styleOverrides).length > 0) {
    if (parsed.view === 'wall') {
      const wallSpecials = styleOverrides.specialsLayout
      overrides.wall = {
        ...styleOverrides,
        ...(wallSpecials !== undefined
          ? { specialsLayout: wallSpecials === 'none' || wallSpecials === 'wide' ? 'none' : 'hero' }
          : {}),
      }
    } else {
      overrides.plaques = styleOverrides
    }
  }

  return overrides
}

function buildViewFilterFields(
  targetView: TrophyRoomViewMode,
  options: StoredViewOptionsByView
): Pick<
  TrophyRoomFilterState,
  | 'view'
  | 'iconStyle'
  | 'borderStyle'
  | 'surfaceStyle'
  | 'specialsLayout'
  | 'clubhouseSizeMetric'
  | 'clubhouseDualLayout'
  | 'clubhouseCuration'
  | 'clubhousePlaqueLayout'
  | 'clubhouseJitter'
  | 'clubhouseLabels'
> {
  if (targetView === 'clubhouse') {
    return {
      view: 'clubhouse',
      iconStyle: DEFAULT_TROPHY_ICON_STYLE,
      borderStyle: DEFAULT_TROPHY_BORDER_STYLE,
      surfaceStyle: DEFAULT_TROPHY_SURFACE_STYLE,
      specialsLayout: DEFAULT_TROPHY_PLAQUES_SPECIALS,
      clubhouseSizeMetric: options.clubhouse.sizeMetric,
      clubhouseDualLayout: options.clubhouse.dualLayout,
      clubhouseCuration: options.clubhouse.curation,
      clubhousePlaqueLayout: options.clubhouse.plaqueLayout,
      clubhouseJitter: options.clubhouse.jitter,
      clubhouseLabels: options.clubhouse.labels,
    }
  }

  const styled = targetView === 'wall' ? options.wall : options.plaques
  return {
    view: targetView,
    iconStyle: styled.iconStyle,
    borderStyle: styled.borderStyle,
    surfaceStyle: styled.surfaceStyle,
    specialsLayout: styled.specialsLayout,
    clubhouseSizeMetric: DEFAULT_CLUBHOUSE_SIZE_METRIC,
    clubhouseDualLayout: DEFAULT_CLUBHOUSE_DUAL_LAYOUT,
    clubhouseCuration: DEFAULT_CLUBHOUSE_CURATION,
    clubhousePlaqueLayout: DEFAULT_CLUBHOUSE_PLAQUE_LAYOUT,
    clubhouseJitter: DEFAULT_CLUBHOUSE_JITTER,
    clubhouseLabels: DEFAULT_CLUBHOUSE_LABELS,
  }
}

export default function TrophyRoomClient({
  results,
  viewerTimeZone,
  viewerCustomerId = null,
  isAdmin = false,
  rawSearchParams,
  serverNowIso,
  defaultUseSampleData,
}: TrophyRoomClientProps) {
  const router = useRouter()
  const tierSelectId = useId()
  const classSelectId = useId()
  const classTooltipId = useId()
  const dentistryFilterTooltipId = useId()
  const searchInputId = useId()
  const emptyEmblemIdPrefix = useId()
  const viewOptionsPanelId = useId()
  const clubhouseWorkshopDrawerId = useId()
  const [showClubhouseWorkshop, setShowClubhouseWorkshop] = useState(false)
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const tourButtonRef = useRef<HTMLButtonElement | null>(null)
  const workshopButtonRef = useRef<HTMLButtonElement | null>(null)
  const lastCleanedTrophyParamRef = useRef<string | null>(null)

  const now = useMemo(() => new Date(serverNowIso), [serverNowIso])

  const parsedRawFilters = useMemo(() => parseTrophyRoomFilters(rawSearchParams), [rawSearchParams])
  const rawTrophyParam = useMemo(() => {
    const raw = Array.isArray(rawSearchParams.trophy)
      ? rawSearchParams.trophy[0]
      : rawSearchParams.trophy
    return typeof raw === 'string' ? raw.trim() : ''
  }, [rawSearchParams.trophy])
  const parsedSampleParam = useMemo(
    () => (isAdmin ? parseSampleQueryParam(rawSearchParams.sample) : null),
    [isAdmin, rawSearchParams.sample]
  )
  const resolvedDefaultUseSampleData = isAdmin ? (defaultUseSampleData ?? false) : false
  const lastDispatchedSearchRef = useRef(parsedRawFilters.search)

  const storedViewPreference = useSyncExternalStore(
    subscribeViewPreference,
    getStoredViewPreferenceSnapshot,
    getServerViewPreferenceSnapshot
  )
  const storedViewOptions = useSyncExternalStore(
    subscribeViewOptions,
    getStoredViewOptionsSnapshot,
    getServerViewOptionsSnapshot
  )
  const tourSeen = useSyncExternalStore(
    subscribeTrophyRoomTourSeen,
    readTrophyRoomTourSeen,
    getServerTrophyRoomTourSeen
  )

  const [useSampleData, setUseSampleData] = useState<boolean>(
    parsedSampleParam ?? resolvedDefaultUseSampleData
  )
  const effectiveUseSampleData = isAdmin && useSampleData
  const [mine, setMine] = useState(parsedRawFilters.mine)
  const [typeFilter, setTypeFilter] = useState<TrophyRoomTypeFilter>(parsedRawFilters.type)
  const [tierFilter, setTierFilter] = useState<TrophyRoomTierFilter>(parsedRawFilters.tier)
  const [carClassFilter, setCarClassFilter] = useState(parsedRawFilters.carClass)
  const [explicitViewMode, setExplicitViewMode] = useState<TrophyRoomViewMode | null>(
    hasExplicitParam(rawSearchParams.view) ? parsedRawFilters.view : null
  )
  const [urlViewOverrides, setUrlViewOverrides] = useState<PartialViewOptionsByView>(() =>
    extractUrlViewOverrides(rawSearchParams, parsedRawFilters)
  )
  const [sessionViewOverrides, setSessionViewOverrides] = useState<PartialViewOptionsByView>({})
  const [showViewOptions, setShowViewOptions] = useState(false)
  const [inspectedTrophyId, setInspectedTrophyId] = useState<string | null>(parsedRawFilters.trophy)
  const [missingTrophyNotice, setMissingTrophyNotice] = useState(false)
  const [prevUnmatchedRawTrophy, setPrevUnmatchedRawTrophy] = useState<string | null>(null)
  const [initialHasDeepLink] = useState(() => Boolean(rawTrophyParam))
  const [tourReplaying, setTourReplaying] = useState(false)
  const [tourDismissed, setTourDismissed] = useState(false)
  const [tourFocusOnOpen, setTourFocusOnOpen] = useState(false)
  const [tourStep, setTourStep] = useState(0)
  const [searchInput, setSearchInput] = useState(parsedRawFilters.search)
  const [lastDispatchedSearch, setLastDispatchedSearch] = useState(parsedRawFilters.search)
  const [inFlightSearches, setInFlightSearches] = useState<string[]>([])

  const viewMode: TrophyRoomViewMode =
    explicitViewMode ?? storedViewPreference ?? parsedRawFilters.view

  const [prevSampleParam, setPrevSampleParam] = useState(parsedSampleParam)
  if (parsedSampleParam !== prevSampleParam) {
    setPrevSampleParam(parsedSampleParam)
    if (parsedSampleParam !== null && isAdmin) {
      setUseSampleData(parsedSampleParam)
    }
  }

  const rawDiscreteKey = [
    parsedRawFilters.mine ? '1' : '0',
    parsedRawFilters.type,
    parsedRawFilters.tier,
    parsedRawFilters.carClass,
    hasExplicitParam(rawSearchParams.view) ? parsedRawFilters.view : '',
    hasExplicitParam(rawSearchParams.icon) ? parsedRawFilters.iconStyle : '',
    hasExplicitParam(rawSearchParams.border) ? parsedRawFilters.borderStyle : '',
    hasExplicitParam(rawSearchParams.surface) ? parsedRawFilters.surfaceStyle : '',
    hasExplicitParam(rawSearchParams.specials) ? parsedRawFilters.specialsLayout : '',
    hasExplicitParam(rawSearchParams.size) ? parsedRawFilters.clubhouseSizeMetric : '',
    hasExplicitParam(rawSearchParams.dual) ? parsedRawFilters.clubhouseDualLayout : '',
    hasExplicitParam(rawSearchParams.shelf) ? parsedRawFilters.clubhouseCuration : '',
    hasExplicitParam(rawSearchParams.plaques) ? parsedRawFilters.clubhousePlaqueLayout : '',
    hasExplicitParam(rawSearchParams.jitter) ? parsedRawFilters.clubhouseJitter : '',
    hasExplicitParam(rawSearchParams.labels) ? parsedRawFilters.clubhouseLabels : '',
    parsedRawFilters.trophy ?? '',
  ].join('|')
  const [prevRawDiscreteKey, setPrevRawDiscreteKey] = useState(rawDiscreteKey)
  if (rawDiscreteKey !== prevRawDiscreteKey) {
    setPrevRawDiscreteKey(rawDiscreteKey)
    setMine(parsedRawFilters.mine)
    setTypeFilter(parsedRawFilters.type)
    setTierFilter(parsedRawFilters.tier)
    setCarClassFilter(parsedRawFilters.carClass)
    if (hasExplicitParam(rawSearchParams.view)) {
      setExplicitViewMode(parsedRawFilters.view)
    }
    setUrlViewOverrides(extractUrlViewOverrides(rawSearchParams, parsedRawFilters))
    setSessionViewOverrides({})
    setInspectedTrophyId(parsedRawFilters.trophy)
    if (parsedRawFilters.trophy) {
      setTourReplaying(false)
    }
  }

  const resolvedViewOptions: StoredViewOptionsByView = useMemo(
    () => ({
      clubhouse: {
        ...storedViewOptions.clubhouse,
        ...urlViewOverrides.clubhouse,
        ...sessionViewOverrides.clubhouse,
      },
      plaques: {
        ...storedViewOptions.plaques,
        ...urlViewOverrides.plaques,
        ...sessionViewOverrides.plaques,
      },
      wall: {
        ...storedViewOptions.wall,
        ...urlViewOverrides.wall,
        ...sessionViewOverrides.wall,
      },
    }),
    [storedViewOptions, urlViewOverrides, sessionViewOverrides]
  )

  const activeClubhouseOptions = resolvedViewOptions.clubhouse
  const activePlaquesOptions = resolvedViewOptions.plaques
  const activeWallOptions = resolvedViewOptions.wall

  const iconStyle: TrophyIconStyle =
    viewMode === 'wall' ? activeWallOptions.iconStyle : activePlaquesOptions.iconStyle
  const borderStyle: TrophyBorderStyle =
    viewMode === 'wall' ? activeWallOptions.borderStyle : activePlaquesOptions.borderStyle
  const surfaceStyle: TrophySurfaceStyle =
    viewMode === 'wall'
      ? activeWallOptions.surfaceStyle
      : viewMode === 'plaques'
        ? activePlaquesOptions.surfaceStyle
        : DEFAULT_TROPHY_SURFACE_STYLE
  const specialsLayout: TrophyPlaquesSpecialsLayout =
    viewMode === 'wall' ? activeWallOptions.specialsLayout : activePlaquesOptions.specialsLayout
  const clubhouseSizeMetric = activeClubhouseOptions.sizeMetric
  const clubhouseDualLayout = activeClubhouseOptions.dualLayout
  const clubhouseCuration = activeClubhouseOptions.curation
  const clubhousePlaqueLayout = activeClubhouseOptions.plaqueLayout
  const clubhouseJitter = activeClubhouseOptions.jitter
  const clubhouseLabels = activeClubhouseOptions.labels

  const activeViewCustomizedCount = useMemo(() => {
    if (viewMode === 'clubhouse') {
      return [
        activeClubhouseOptions.sizeMetric !== DEFAULT_CLUBHOUSE_OPTIONS.sizeMetric,
        activeClubhouseOptions.dualLayout !== DEFAULT_CLUBHOUSE_OPTIONS.dualLayout,
        activeClubhouseOptions.curation !== DEFAULT_CLUBHOUSE_OPTIONS.curation,
        activeClubhouseOptions.plaqueLayout !== DEFAULT_CLUBHOUSE_OPTIONS.plaqueLayout,
        activeClubhouseOptions.jitter !== DEFAULT_CLUBHOUSE_OPTIONS.jitter,
        activeClubhouseOptions.labels !== DEFAULT_CLUBHOUSE_OPTIONS.labels,
      ].filter(Boolean).length
    }
    if (viewMode === 'wall') {
      return [
        activeWallOptions.iconStyle !== DEFAULT_WALL_OPTIONS.iconStyle,
        activeWallOptions.borderStyle !== DEFAULT_WALL_OPTIONS.borderStyle,
        activeWallOptions.surfaceStyle !== DEFAULT_WALL_OPTIONS.surfaceStyle,
        activeWallOptions.specialsLayout !== DEFAULT_WALL_OPTIONS.specialsLayout,
      ].filter(Boolean).length
    }
    return [
      activePlaquesOptions.iconStyle !== DEFAULT_PLAQUES_OPTIONS.iconStyle,
      activePlaquesOptions.borderStyle !== DEFAULT_PLAQUES_OPTIONS.borderStyle,
      activePlaquesOptions.surfaceStyle !== DEFAULT_PLAQUES_OPTIONS.surfaceStyle,
      activePlaquesOptions.specialsLayout !== DEFAULT_PLAQUES_OPTIONS.specialsLayout,
    ].filter(Boolean).length
  }, [viewMode, activeClubhouseOptions, activePlaquesOptions, activeWallOptions])

  const [prevRawSearch, setPrevRawSearch] = useState(parsedRawFilters.search)
  if (parsedRawFilters.search !== prevRawSearch) {
    setPrevRawSearch(parsedRawFilters.search)
    const matchIndex = inFlightSearches.indexOf(parsedRawFilters.search)
    if (matchIndex !== -1) {
      setInFlightSearches(inFlightSearches.slice(matchIndex + 1))
    } else {
      setSearchInput(parsedRawFilters.search)
      setLastDispatchedSearch(parsedRawFilters.search)
      setInFlightSearches([])
    }
  }

  useEffect(() => {
    lastDispatchedSearchRef.current = lastDispatchedSearch
  }, [lastDispatchedSearch])

  const clearPendingSearchSync = useCallback(() => {
    if (searchTimerRef.current !== null) {
      clearTimeout(searchTimerRef.current)
      searchTimerRef.current = null
    }
  }, [])

  useEffect(() => clearPendingSearchSync, [clearPendingSearchSync])

  const activeSourceResults = useMemo(
    () =>
      effectiveUseSampleData ? buildPreviewMockResults(serverNowIso, viewerCustomerId) : results,
    [effectiveUseSampleData, serverNowIso, viewerCustomerId, results]
  )

  const allCards = useMemo(
    () => expandTrophyCards(activeSourceResults, { viewerCustomerId }),
    [activeSourceResults, viewerCustomerId]
  )

  const allDisplayItems = useMemo(
    () => buildTrophyDisplayItems(allCards, { paired: true }),
    [allCards]
  )

  const filter = useMemo(
    () => resolveResultsTimeframeFilter(allCards, rawSearchParams, now),
    [allCards, rawSearchParams, now]
  )

  const timeframeCards = useMemo(
    () => allCards.filter((card) => matchesResultsTimeframe(card.startTime, filter)),
    [allCards, filter]
  )

  const timeframeDisplayItems = useMemo(
    () => buildTrophyDisplayItems(timeframeCards, { paired: true }),
    [timeframeCards]
  )

  const dataFilters: TrophyRoomFilterState = useMemo(
    () => ({
      ...DEFAULT_TROPHY_ROOM_FILTERS,
      mine,
      type: typeFilter,
      tier: tierFilter,
      carClass: carClassFilter,
      search: searchInput,
    }),
    [mine, typeFilter, tierFilter, carClassFilter, searchInput]
  )

  const activeFilters: TrophyRoomFilterState = useMemo(
    () => ({
      ...dataFilters,
      ...buildViewFilterFields(viewMode, resolvedViewOptions),
      trophy: inspectedTrophyId,
    }),
    [dataFilters, viewMode, resolvedViewOptions, inspectedTrophyId]
  )

  const filterResult = useMemo(
    () =>
      applyTrophyDisplayItemFilters(timeframeDisplayItems, dataFilters, {
        viewerCustomerId,
      }),
    [timeframeDisplayItems, dataFilters, viewerCustomerId]
  )

  const cabinetScopeTotals = useMemo(() => {
    const scopeResult = applyTrophyDisplayItemFilters(
      timeframeDisplayItems,
      {
        ...dataFilters,
        type: 'all',
        tier: 'all',
      },
      { viewerCustomerId }
    )
    return {
      hasAny: scopeResult.filteredCards.length > 0,
      totals: computeTeamTrophyTotals(scopeResult.filteredCards),
    }
  }, [timeframeDisplayItems, dataFilters, viewerCustomerId])

  const displayItems = filterResult.filteredItems
  const cards = filterResult.filteredCards
  const teamTotals = useMemo(() => computeTeamTrophyTotals(cards), [cards])

  // Look up deep-linked / inspected award across ALL earned awards (even if outside the active timeframe)
  const inspectedItem = useMemo(() => {
    if (!inspectedTrophyId) return null
    return (
      allDisplayItems.find(
        (item) => item.raceResultId === inspectedTrophyId || item.itemId === inspectedTrophyId
      ) ?? null
    )
  }, [allDisplayItems, inspectedTrophyId])

  const rawTrophyExists = useMemo(() => {
    if (!parsedRawFilters.trophy) return false
    return allDisplayItems.some(
      (item) =>
        item.raceResultId === parsedRawFilters.trophy || item.itemId === parsedRawFilters.trophy
    )
  }, [allDisplayItems, parsedRawFilters.trophy])

  // Detect unknown or malformed ?trophy= query parameters during render (zero setState in useEffect)
  const unmatchedRawTrophy =
    rawTrophyParam && (!parsedRawFilters.trophy || !rawTrophyExists) ? rawTrophyParam : null
  if (unmatchedRawTrophy !== null && unmatchedRawTrophy !== prevUnmatchedRawTrophy) {
    setPrevUnmatchedRawTrophy(unmatchedRawTrophy)
    setMissingTrophyNotice(true)
    if (inspectedTrophyId !== null) {
      setInspectedTrophyId(null)
    }
  }

  const tourOpen =
    !inspectedItem && (tourReplaying || (!tourSeen && !tourDismissed && !initialHasDeepLink))

  const inspectedIndex = useMemo(() => {
    if (!inspectedItem) return -1
    return displayItems.findIndex(
      (item) =>
        item.raceResultId === inspectedItem.raceResultId || item.itemId === inspectedItem.itemId
    )
  }, [displayItems, inspectedItem])

  const timeframeSelection: TrophyRoomTimeframeSelection = useMemo(() => {
    if (filter.timeframe === 'all') {
      return { timeframe: 'all' }
    }
    if (filter.timeframe === 'year') {
      return { timeframe: 'year', year: filter.selectedYear }
    }
    if (filter.timeframe === 'season') {
      return { timeframe: 'season', seasonKey: filter.selectedSeason?.key ?? null }
    }
    return { timeframe: 'rolling', rollingWindow: filter.selectedRollingWindow }
  }, [filter.timeframe, filter.selectedRollingWindow, filter.selectedYear, filter.selectedSeason])

  const extraQueryParams = useMemo(() => {
    const params = toTrophyRoomQueryParams({
      ...activeFilters,
      carClass: filterResult.resolvedCarClass,
    })
    if (isAdmin && (effectiveUseSampleData || parsedSampleParam !== null)) {
      params.sample = effectiveUseSampleData ? '1' : '0'
    }
    return params
  }, [
    activeFilters,
    filterResult.resolvedCarClass,
    isAdmin,
    parsedSampleParam,
    effectiveUseSampleData,
  ])

  const pushUrl = useCallback(
    (href: string, mode: 'push' | 'replace' = 'push') => {
      if (mode === 'replace' && typeof router.replace === 'function') {
        router.replace(href, { scroll: false })
        return
      }
      router.push(href, { scroll: false })
    },
    [router]
  )

  const handleBeforeTimeframeNavigate = useCallback(() => {
    clearPendingSearchSync()
    const trimmedSearch = searchInput.trim()
    if (trimmedSearch !== lastDispatchedSearchRef.current) {
      lastDispatchedSearchRef.current = trimmedSearch
      setLastDispatchedSearch(trimmedSearch)
      setInFlightSearches((prev) => [...prev.slice(-19), trimmedSearch])
    }
  }, [clearPendingSearchSync, searchInput])

  const syncFiltersToUrl = useCallback(
    (
      nextFilters: TrophyRoomFilterState,
      options?: { mode?: 'push' | 'replace'; sampleOverride?: boolean }
    ) => {
      clearPendingSearchSync()
      const nextSearch = nextFilters.search.trim()
      if (nextSearch !== lastDispatchedSearchRef.current) {
        lastDispatchedSearchRef.current = nextSearch
        setLastDispatchedSearch(nextSearch)
        setInFlightSearches((prev) => [...prev.slice(-19), nextSearch])
      }
      const queryParams = toTrophyRoomQueryParams(nextFilters)
      const sampleVal = isAdmin
        ? options?.sampleOverride !== undefined
          ? options.sampleOverride
          : effectiveUseSampleData || parsedSampleParam !== null
            ? effectiveUseSampleData
            : null
        : null
      if (sampleVal !== null) {
        queryParams.sample = sampleVal ? '1' : '0'
      }
      const href = buildResultsTimeframeHref('/trophy-room', timeframeSelection, queryParams)
      pushUrl(href, options?.mode ?? 'push')
    },
    [
      clearPendingSearchSync,
      isAdmin,
      parsedSampleParam,
      pushUrl,
      timeframeSelection,
      effectiveUseSampleData,
    ]
  )

  const handleSearchChange = (nextValue: string) => {
    setSearchInput(nextValue)
    clearPendingSearchSync()
    const trimmedSearch = nextValue.trim()
    if (trimmedSearch === lastDispatchedSearchRef.current) {
      return
    }
    const snapshotFilters: TrophyRoomFilterState = {
      ...activeFilters,
      carClass: filterResult.resolvedCarClass,
      search: trimmedSearch,
    }
    searchTimerRef.current = setTimeout(() => {
      searchTimerRef.current = null
      syncFiltersToUrl(snapshotFilters, { mode: 'replace' })
    }, SEARCH_DEBOUNCE_MS)
  }

  const handleToggleMine = () => {
    const nextMine = !mine
    setMine(nextMine)
    syncFiltersToUrl({ ...activeFilters, carClass: filterResult.resolvedCarClass, mine: nextMine })
  }

  const handleTypeSelect = (nextType: TrophyRoomTypeFilter) => {
    setTypeFilter(nextType)
    syncFiltersToUrl({ ...activeFilters, carClass: filterResult.resolvedCarClass, type: nextType })
  }

  const handleTierChange = (nextTier: TrophyRoomTierFilter) => {
    setTierFilter(nextTier)
    syncFiltersToUrl({ ...activeFilters, carClass: filterResult.resolvedCarClass, tier: nextTier })
  }

  const handleCarClassChange = (nextClass: string) => {
    setCarClassFilter(nextClass)
    syncFiltersToUrl({ ...activeFilters, carClass: nextClass })
  }

  const persistAndSyncViewOptions = (
    targetView: TrophyRoomViewMode,
    nextOptions: StoredViewOptionsByView
  ) => {
    writeStoredViewOptions(nextOptions)
    syncFiltersToUrl(
      {
        ...activeFilters,
        carClass: filterResult.resolvedCarClass,
        ...buildViewFilterFields(targetView, nextOptions),
      },
      { mode: 'replace' }
    )
  }

  const handleViewChange = (nextView: TrophyRoomViewMode) => {
    setExplicitViewMode(nextView)
    try {
      window.localStorage.setItem(VIEW_PREFERENCE_STORAGE_KEY, nextView)
    } catch {
      // Ignore storage errors
    }
    syncFiltersToUrl(
      {
        ...activeFilters,
        carClass: filterResult.resolvedCarClass,
        ...buildViewFilterFields(nextView, resolvedViewOptions),
      },
      { mode: 'replace' }
    )
  }

  const updateStyledViewOption = <K extends keyof PlaquesViewOptions>(
    key: K,
    value: PlaquesViewOptions[K]
  ) => {
    const targetView: 'plaques' | 'wall' = viewMode === 'wall' ? 'wall' : 'plaques'
    const nextViewBlock =
      targetView === 'wall'
        ? { ...resolvedViewOptions.wall, [key]: value }
        : { ...resolvedViewOptions.plaques, [key]: value }
    const nextAll: StoredViewOptionsByView = {
      ...resolvedViewOptions,
      [targetView]: nextViewBlock,
    }
    setSessionViewOverrides((prev) => ({
      ...prev,
      [targetView]: { ...prev[targetView], [key]: value },
    }))
    persistAndSyncViewOptions(targetView, nextAll)
  }

  const updateClubhouseOption = <K extends keyof ClubhouseViewOptions>(
    key: K,
    value: ClubhouseViewOptions[K]
  ) => {
    const nextClubhouse: ClubhouseViewOptions = {
      ...resolvedViewOptions.clubhouse,
      [key]: value,
    }
    const nextAll: StoredViewOptionsByView = {
      ...resolvedViewOptions,
      clubhouse: nextClubhouse,
    }
    setSessionViewOverrides((prev) => ({
      ...prev,
      clubhouse: { ...prev.clubhouse, [key]: value },
    }))
    persistAndSyncViewOptions('clubhouse', nextAll)
  }

  const handleIconStyleChange = (nextStyle: TrophyIconStyle) => {
    updateStyledViewOption('iconStyle', nextStyle)
  }

  const handleBorderStyleChange = (nextStyle: TrophyBorderStyle) => {
    updateStyledViewOption('borderStyle', nextStyle)
  }

  const handleSurfaceStyleChange = (nextStyle: TrophySurfaceStyle) => {
    updateStyledViewOption('surfaceStyle', nextStyle)
  }

  const handleSpecialsLayoutChange = (nextLayout: TrophyPlaquesSpecialsLayout) => {
    updateStyledViewOption('specialsLayout', nextLayout)
  }

  const handleClubhouseSizeMetricChange = (nextMetric: TrophyClubhouseSizeMetric) => {
    updateClubhouseOption('sizeMetric', nextMetric)
  }

  const handleClubhouseDualLayoutChange = (nextDual: TrophyClubhouseDualLayout) => {
    updateClubhouseOption('dualLayout', nextDual)
  }

  const handleClubhouseCurationChange = (nextCuration: TrophyClubhouseCuration) => {
    updateClubhouseOption('curation', nextCuration)
  }

  const handleClubhousePlaqueLayoutChange = (nextPlaqueLayout: TrophyClubhousePlaqueLayout) => {
    updateClubhouseOption('plaqueLayout', nextPlaqueLayout)
  }

  const handleClubhouseJitterChange = (nextJitter: TrophyClubhouseJitter) => {
    updateClubhouseOption('jitter', nextJitter)
  }

  const handleClubhouseLabelsChange = (nextLabels: TrophyClubhouseLabels) => {
    updateClubhouseOption('labels', nextLabels)
  }

  const handleResetActiveViewOptions = () => {
    const defaultForView = DEFAULT_VIEW_OPTIONS_BY_VIEW[viewMode]
    const nextAll: StoredViewOptionsByView = {
      ...resolvedViewOptions,
      [viewMode]: defaultForView,
    }
    setUrlViewOverrides((prev) => ({
      ...prev,
      [viewMode]: undefined,
    }))
    setSessionViewOverrides((prev) => ({
      ...prev,
      [viewMode]: defaultForView,
    }))
    persistAndSyncViewOptions(viewMode, nextAll)
  }

  const handleDataSourceChange = (nextSample: boolean) => {
    if (!isAdmin) return
    setUseSampleData(nextSample)
    setInspectedTrophyId(null)
    setMissingTrophyNotice(false)
    syncFiltersToUrl(
      { ...activeFilters, carClass: filterResult.resolvedCarClass, trophy: null },
      { mode: 'replace', sampleOverride: nextSample }
    )
  }

  const handleInspectItem = useCallback(
    (item: TrophyDisplayItem) => {
      setMissingTrophyNotice(false)
      setTourReplaying(false)
      setInspectedTrophyId(item.raceResultId)
      syncFiltersToUrl(
        {
          ...activeFilters,
          carClass: filterResult.resolvedCarClass,
          trophy: item.raceResultId,
        },
        { mode: 'replace' }
      )
    },
    [activeFilters, filterResult.resolvedCarClass, syncFiltersToUrl]
  )

  const handleCloseModal = useCallback(() => {
    setInspectedTrophyId(null)
    syncFiltersToUrl(
      {
        ...activeFilters,
        carClass: filterResult.resolvedCarClass,
        trophy: null,
      },
      { mode: 'replace' }
    )
  }, [activeFilters, filterResult.resolvedCarClass, syncFiltersToUrl])

  // Strip unknown or malformed ?trophy= query parameters from the URL once (zero setState in effect)
  useEffect(() => {
    if (!unmatchedRawTrophy || lastCleanedTrophyParamRef.current === unmatchedRawTrophy) return
    lastCleanedTrophyParamRef.current = unmatchedRawTrophy
    syncFiltersToUrl(
      {
        ...activeFilters,
        carClass: filterResult.resolvedCarClass,
        trophy: null,
      },
      { mode: 'replace' }
    )
  }, [activeFilters, filterResult.resolvedCarClass, syncFiltersToUrl, unmatchedRawTrophy])

  const handleCloseTour = useCallback(() => {
    const shouldRestoreFocus = tourFocusOnOpen
    setTourReplaying(false)
    setTourDismissed(true)
    setTourFocusOnOpen(false)
    markTrophyRoomTourSeen()
    if (shouldRestoreFocus) {
      tourButtonRef.current?.focus()
    }
  }, [tourFocusOnOpen])

  const handleReplayTour = useCallback(() => {
    setTourStep(0)
    setTourDismissed(false)
    setTourFocusOnOpen(true)
    setTourReplaying(true)
  }, [])

  const handleNavigatePrevious = useCallback(() => {
    if (inspectedIndex > 0) {
      handleInspectItem(displayItems[inspectedIndex - 1])
    }
  }, [displayItems, handleInspectItem, inspectedIndex])

  const handleNavigateNext = useCallback(() => {
    if (inspectedIndex >= 0 && inspectedIndex < displayItems.length - 1) {
      handleInspectItem(displayItems[inspectedIndex + 1])
    }
  }, [displayItems, handleInspectItem, inspectedIndex])

  const handleCabinetShortcut = (
    targetType: TrophyRoomTypeFilter,
    targetTier: TrophyRoomTierFilter
  ) => {
    const isAlreadyActive = typeFilter === targetType && tierFilter === targetTier
    const nextType: TrophyRoomTypeFilter = isAlreadyActive ? 'all' : targetType
    const nextTier: TrophyRoomTierFilter = isAlreadyActive ? 'all' : targetTier
    setTypeFilter(nextType)
    setTierFilter(nextTier)
    syncFiltersToUrl({
      ...activeFilters,
      carClass: filterResult.resolvedCarClass,
      type: nextType,
      tier: nextTier,
    })
  }

  const handleClearSearch = () => {
    setSearchInput('')
    syncFiltersToUrl(
      { ...activeFilters, carClass: filterResult.resolvedCarClass, search: '' },
      { mode: 'replace' }
    )
  }

  const handleResetFilters = () => {
    setMine(DEFAULT_TROPHY_ROOM_FILTERS.mine)
    setTypeFilter(DEFAULT_TROPHY_ROOM_FILTERS.type)
    setTierFilter(DEFAULT_TROPHY_ROOM_FILTERS.tier)
    setCarClassFilter(DEFAULT_TROPHY_ROOM_FILTERS.carClass)
    setSearchInput(DEFAULT_TROPHY_ROOM_FILTERS.search)
    syncFiltersToUrl({
      ...DEFAULT_TROPHY_ROOM_FILTERS,
      ...buildViewFilterFields(viewMode, resolvedViewOptions),
      trophy: inspectedTrophyId,
    })
  }

  const isPeriodEmpty = timeframeDisplayItems.length === 0 && allDisplayItems.length > 0
  const isFilterEmpty = timeframeDisplayItems.length > 0 && displayItems.length === 0

  const toolbarSummary = useMemo(() => {
    const podiumCount = teamTotals.podiumTotal
    const dentistryCount = teamTotals.dentistryTotal
    const totalCount = cards.length
    const podiumNoun = podiumCount === 1 ? 'Podium' : 'Podiums'
    if (filterResult.hasActiveFilters) {
      const poolNoun = timeframeCards.length === 1 ? 'trophy' : 'trophies'
      return `Showing ${totalCount} of ${timeframeCards.length} ${poolNoun} · ${podiumCount} ${podiumNoun} · ${dentistryCount} Dentistry`
    }
    const trophyNoun = totalCount === 1 ? 'trophy' : 'trophies'
    return `${totalCount} ${trophyNoun} · ${podiumCount} ${podiumNoun} · ${dentistryCount} Dentistry`
  }, [
    cards.length,
    timeframeCards.length,
    teamTotals.podiumTotal,
    teamTotals.dentistryTotal,
    filterResult.hasActiveFilters,
  ])

  const handleCloseWorkshop = useCallback(() => {
    setShowClubhouseWorkshop(false)
    workshopButtonRef.current?.focus()
  }, [])

  const renderActiveView = () => {
    if (viewMode === 'clubhouse') {
      return (
        <ClubhouseWallView
          items={displayItems}
          typeFilter={typeFilter}
          timeZone={viewerTimeZone}
          sizeMetric={clubhouseSizeMetric}
          dualLayout={clubhouseDualLayout}
          curation={clubhouseCuration}
          plaqueLayout={clubhousePlaqueLayout}
          jitter={clubhouseJitter}
          labels={clubhouseLabels}
          isAdmin={isAdmin}
          showWorkshop={isAdmin && showClubhouseWorkshop}
          workshopDrawerId={clubhouseWorkshopDrawerId}
          onCloseWorkshop={handleCloseWorkshop}
          onCurationChange={handleClubhouseCurationChange}
          onInspect={handleInspectItem}
        />
      )
    }

    const sharedProps = {
      items: displayItems,
      timeZone: viewerTimeZone,
      viewerCustomerId,
      iconStyle,
      borderStyle,
      surfaceStyle,
      specialsLayout,
      onInspect: handleInspectItem,
    }

    if (viewMode === 'wall') {
      return <HeritageWallView {...sharedProps} />
    }
    return <MetallicPlaquesView {...sharedProps} />
  }

  return (
    <div className={`${styles.container} ${PAGE_SURFACE_CLASSES[surfaceStyle]}`}>
      <div className={styles.content}>
        <header className={styles.header}>
          <div className={styles.titleGroup}>
            <h1 className={styles.title}>Trophy Room</h1>
            <p className={styles.subtitle}>
              Celebrating our community&apos;s podium finishes and clean-driving Dentistry Awards
              together — newest first.
            </p>
          </div>

          <div className={styles.timeframeTourWrap} data-tour-target="timeframe">
            <ResultsTimeframeFilters
              basePath="/trophy-room"
              timeframe={filter.timeframe}
              selectedRollingWindow={filter.selectedRollingWindow}
              selectedYear={filter.selectedYear}
              selectedSeasonKey={filter.selectedSeason?.key ?? null}
              availableYears={filter.availableYears}
              availableSeasons={filter.availableSeasons}
              extraQueryParams={extraQueryParams}
              onBeforeNavigate={handleBeforeTimeframeNavigate}
            />
          </div>
        </header>

        {missingTrophyNotice && (
          <div className={styles.missingTrophyNotice} role="status">
            <div className={styles.missingTrophyText}>
              <AlertCircle size={15} aria-hidden="true" />
              <span>That award wasn&apos;t found in the Trophy Room.</span>
            </div>
            <button
              type="button"
              className={styles.missingTrophyDismiss}
              aria-label="Dismiss award not found notice"
              onClick={() => setMissingTrophyNotice(false)}
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        )}

        <section className={styles.filtersToolbar} aria-label="Trophy Room filters">
          <div className={styles.filtersControlsRow} data-tour-target="filters">
            <button
              type="button"
              aria-pressed={mine}
              onClick={handleToggleMine}
              className={`${styles.myTrophiesButton} ${mine ? styles.myTrophiesButtonActive : ''}`}
            >
              <User size={14} aria-hidden="true" />
              <span>My Trophies</span>
            </button>

            <div className={styles.typeGroup} role="group" aria-label="Trophy type filter">
              {TROPHY_TYPE_OPTIONS.map((option) => {
                const button = (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={typeFilter === option.value}
                    aria-describedby={
                      option.value === 'dentistry' ? dentistryFilterTooltipId : undefined
                    }
                    onClick={() => handleTypeSelect(option.value)}
                    className={`${styles.typeButton} ${
                      typeFilter === option.value ? styles.typeButtonActive : ''
                    }`}
                  >
                    {option.label}
                  </button>
                )

                if (option.value === 'dentistry') {
                  return (
                    <Tooltip
                      key={option.value}
                      id={dentistryFilterTooltipId}
                      content={DENTISTRY_AWARD_EXPLANATION}
                      position="bottom"
                      multiline
                      className={styles.typeTooltipWrap}
                    >
                      {button}
                    </Tooltip>
                  )
                }

                return button
              })}
            </div>

            <div className={styles.selectField}>
              <label htmlFor={tierSelectId} className={styles.filterLabel}>
                Tier
              </label>
              <select
                id={tierSelectId}
                aria-label="Award Tier"
                className={styles.filterSelect}
                value={tierFilter}
                onChange={(e) => handleTierChange(e.target.value as TrophyRoomTierFilter)}
              >
                {TROPHY_TIER_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>

            <div className={styles.selectField}>
              <label htmlFor={classSelectId} className={styles.filterLabel}>
                Class
              </label>
              <Tooltip
                id={classTooltipId}
                content={filterResult.carClassDisabledReason ?? ''}
                disabled={!filterResult.isCarClassDisabled}
                multiline
                className={styles.classTooltipWrap}
              >
                <select
                  id={classSelectId}
                  aria-label="Car Class"
                  className={styles.filterSelect}
                  value={filterResult.resolvedCarClass}
                  disabled={filterResult.isCarClassDisabled}
                  aria-describedby={filterResult.isCarClassDisabled ? classTooltipId : undefined}
                  onChange={(e) => handleCarClassChange(e.target.value)}
                >
                  <option value="">All Classes</option>
                  {filterResult.dropdownCarClasses.map((carClass) => (
                    <option key={carClass} value={carClass}>
                      {carClass}
                    </option>
                  ))}
                </select>
              </Tooltip>
            </div>

            <div className={styles.searchField}>
              <label htmlFor={searchInputId} className={styles.srOnly}>
                Search by event or track
              </label>
              <Search size={14} className={styles.searchIcon} aria-hidden="true" />
              <input
                id={searchInputId}
                type="search"
                aria-label="Search by event or track"
                placeholder="Search event or track..."
                className={styles.searchInput}
                value={searchInput}
                onChange={(e) => handleSearchChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    syncFiltersToUrl(
                      {
                        ...activeFilters,
                        carClass: filterResult.resolvedCarClass,
                        search: searchInput.trim(),
                      },
                      { mode: 'replace' }
                    )
                  }
                }}
              />
              {searchInput.length > 0 && (
                <button
                  type="button"
                  aria-label="Clear search"
                  className={styles.clearSearchButton}
                  onClick={handleClearSearch}
                >
                  <X size={13} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>

          <div className={styles.filtersViewRow} data-tour-target="views">
            <div className={styles.previewGroup} role="group" aria-label="Trophy Room view">
              <Tooltip
                multiline
                position="bottom"
                content="Switch between Trophy Room presentation layouts. Each view remembers its own display options in this browser."
              >
                <span className={styles.previewGroupLabel}>
                  <LayoutGrid size={13} aria-hidden="true" />
                  <span>View</span>
                </span>
              </Tooltip>
              <div className={styles.previewButtonTrack}>
                {TROPHY_ROOM_VIEW_OPTIONS.map((option) => (
                  <Tooltip
                    key={option.id}
                    multiline
                    position="bottom"
                    content={VIEW_OPTION_TOOLTIPS[option.id]}
                  >
                    <button
                      type="button"
                      aria-pressed={viewMode === option.id}
                      onClick={() => handleViewChange(option.id)}
                      className={`${styles.previewButton} ${
                        viewMode === option.id ? styles.previewButtonActive : ''
                      }`}
                    >
                      {option.id === 'plaques' ? (
                        <LayoutGrid size={13} aria-hidden="true" />
                      ) : option.id === 'clubhouse' ? (
                        <Award size={13} aria-hidden="true" />
                      ) : (
                        <List size={13} aria-hidden="true" />
                      )}
                      <span className={styles.previewLabel}>{option.title}</span>
                    </button>
                  </Tooltip>
                ))}
              </div>
            </div>

            <div className={styles.filtersViewActions}>
              <Tooltip
                multiline
                position="bottom"
                content={`Show or hide customization options for ${VIEW_TITLES[viewMode]}. Selections are saved per view in this browser.`}
              >
                <button
                  type="button"
                  aria-expanded={showViewOptions}
                  aria-controls={viewOptionsPanelId}
                  onClick={() => setShowViewOptions((open) => !open)}
                  className={`${styles.viewOptionsToggle} ${
                    showViewOptions ? styles.viewOptionsToggleOpen : ''
                  }`}
                >
                  <SlidersHorizontal size={13} aria-hidden="true" />
                  <span>View Options</span>
                  {activeViewCustomizedCount > 0 && (
                    <span
                      className={styles.viewOptionsBadge}
                      aria-label={`${activeViewCustomizedCount} customized`}
                    >
                      {activeViewCustomizedCount}
                    </span>
                  )}
                  <ChevronDown
                    size={13}
                    aria-hidden="true"
                    className={`${styles.viewOptionsChevron} ${
                      showViewOptions ? styles.viewOptionsChevronOpen : ''
                    }`}
                  />
                </button>
              </Tooltip>

              <Tooltip
                multiline
                position="bottom"
                content="Take a quick 4-step walkthrough of timeframes, filters, views, and award details."
              >
                <button
                  ref={tourButtonRef}
                  type="button"
                  onClick={handleReplayTour}
                  aria-label="Start Trophy Room tour"
                  aria-expanded={tourOpen}
                  className={styles.tourReplayButton}
                >
                  <HelpCircle size={13} aria-hidden="true" />
                  <span>Tour</span>
                </button>
              </Tooltip>
            </div>
          </div>

          {showViewOptions && (
            <div
              id={viewOptionsPanelId}
              className={styles.viewOptionsDrawer}
              role="region"
              aria-label={`${VIEW_TITLES[viewMode]} view options`}
            >
              <div className={styles.viewOptionsHeader}>
                <div className={styles.viewOptionsHeadingGroup}>
                  <span className={styles.viewOptionsTitle}>{VIEW_TITLES[viewMode]} Options</span>
                  <span className={styles.viewOptionsSavedHint}>Saved in this browser</span>
                </div>
                <Tooltip
                  multiline
                  position="bottom"
                  content={`Reset ${VIEW_TITLES[viewMode]} options back to defaults without affecting other views.`}
                >
                  <button
                    type="button"
                    className={styles.viewOptionsResetBtn}
                    disabled={activeViewCustomizedCount === 0}
                    onClick={handleResetActiveViewOptions}
                  >
                    <RotateCcw size={12} aria-hidden="true" />
                    <span>Reset to defaults</span>
                  </button>
                </Tooltip>
              </div>

              <div className={styles.previewGroups}>
                {viewMode === 'clubhouse' ? (
                  <>
                    <div
                      className={styles.previewGroup}
                      role="group"
                      aria-label="Clubhouse trophy sizing metric"
                    >
                      <Tooltip
                        multiline
                        position="bottom"
                        content="Metric used to scale trophies from Little League shop cups up to monumental Crown Jewels."
                      >
                        <span className={styles.previewGroupLabel}>
                          <span>Size</span>
                        </span>
                      </Tooltip>
                      <div className={styles.previewButtonTrack}>
                        {TROPHY_CLUBHOUSE_SIZE_OPTIONS.map((option) => (
                          <Tooltip
                            key={option.value}
                            multiline
                            position="bottom"
                            content={CLUBHOUSE_SIZE_TOOLTIPS[option.value]}
                          >
                            <button
                              type="button"
                              aria-pressed={clubhouseSizeMetric === option.value}
                              onClick={() => handleClubhouseSizeMetricChange(option.value)}
                              className={`${styles.previewButton} ${
                                clubhouseSizeMetric === option.value
                                  ? styles.previewButtonActive
                                  : ''
                              }`}
                            >
                              <span className={styles.previewLabel}>{option.label}</span>
                            </button>
                          </Tooltip>
                        ))}
                      </div>
                    </div>

                    <div
                      className={styles.previewGroup}
                      role="group"
                      aria-label="Clubhouse dual-award layout"
                    >
                      <Tooltip
                        multiline
                        position="bottom"
                        content="How races that win both a Podium finish and a Clean Driving Dentistry Award are arranged."
                      >
                        <span className={styles.previewGroupLabel}>
                          <span>Pairs</span>
                        </span>
                      </Tooltip>
                      <div className={styles.previewButtonTrack}>
                        {TROPHY_CLUBHOUSE_DUAL_OPTIONS.map((option) => (
                          <Tooltip
                            key={option.value}
                            multiline
                            position="bottom"
                            content={CLUBHOUSE_DUAL_TOOLTIPS[option.value]}
                          >
                            <button
                              type="button"
                              aria-pressed={clubhouseDualLayout === option.value}
                              onClick={() => handleClubhouseDualLayoutChange(option.value)}
                              className={`${styles.previewButton} ${
                                clubhouseDualLayout === option.value
                                  ? styles.previewButtonActive
                                  : ''
                              }`}
                            >
                              <span className={styles.previewLabel}>{option.label}</span>
                            </button>
                          </Tooltip>
                        ))}
                      </div>
                    </div>

                    <div
                      className={styles.previewGroup}
                      role="group"
                      aria-label="Clubhouse shelf curation mode"
                    >
                      <Tooltip
                        multiline
                        position="bottom"
                        content="Controls how many awards appear on the wall at once when your collection grows past 16."
                      >
                        <span className={styles.previewGroupLabel}>
                          <span>Shelf</span>
                        </span>
                      </Tooltip>
                      <div className={styles.previewButtonTrack}>
                        {TROPHY_CLUBHOUSE_CURATION_OPTIONS.map((option) => (
                          <Tooltip
                            key={option.value}
                            multiline
                            position="bottom"
                            content={CLUBHOUSE_CURATION_TOOLTIPS[option.value]}
                          >
                            <button
                              type="button"
                              aria-pressed={clubhouseCuration === option.value}
                              onClick={() => handleClubhouseCurationChange(option.value)}
                              className={`${styles.previewButton} ${
                                clubhouseCuration === option.value ? styles.previewButtonActive : ''
                              }`}
                            >
                              <span className={styles.previewLabel}>{option.label}</span>
                            </button>
                          </Tooltip>
                        ))}
                      </div>
                    </div>

                    <div
                      className={styles.previewGroup}
                      role="group"
                      aria-label="Clubhouse plaque placement layout"
                    >
                      <Tooltip
                        multiline
                        position="bottom"
                        content="Controls where Silver/Bronze series plaques hang relative to oak shelves (Special Events, Crown Jewels & Gold finishes are always physical trophies)."
                      >
                        <span className={styles.previewGroupLabel}>
                          <span>Plaques</span>
                        </span>
                      </Tooltip>
                      <div className={styles.previewButtonTrack}>
                        {TROPHY_CLUBHOUSE_PLAQUE_OPTIONS.map((option) => (
                          <Tooltip
                            key={option.value}
                            multiline
                            position="bottom"
                            content={CLUBHOUSE_PLAQUE_TOOLTIPS[option.value]}
                          >
                            <button
                              type="button"
                              aria-pressed={clubhousePlaqueLayout === option.value}
                              onClick={() => handleClubhousePlaqueLayoutChange(option.value)}
                              className={`${styles.previewButton} ${
                                clubhousePlaqueLayout === option.value
                                  ? styles.previewButtonActive
                                  : ''
                              }`}
                            >
                              <span className={styles.previewLabel}>{option.label}</span>
                            </button>
                          </Tooltip>
                        ))}
                      </div>
                    </div>

                    <div
                      className={styles.previewGroup}
                      role="group"
                      aria-label="Clubhouse placement jitter"
                    >
                      <Tooltip
                        multiline
                        position="bottom"
                        content="Controls how much random spacing, nail-height stagger, plank-depth shift, and hang tilt are applied so awards feel hand-placed instead of ruler-aligned."
                      >
                        <span className={styles.previewGroupLabel}>
                          <span>Jitter</span>
                        </span>
                      </Tooltip>
                      <div className={styles.previewButtonTrack}>
                        {TROPHY_CLUBHOUSE_JITTER_OPTIONS.map((option) => (
                          <Tooltip
                            key={option.value}
                            multiline
                            position="bottom"
                            content={CLUBHOUSE_JITTER_TOOLTIPS[option.value]}
                          >
                            <button
                              type="button"
                              aria-pressed={clubhouseJitter === option.value}
                              onClick={() => handleClubhouseJitterChange(option.value)}
                              className={`${styles.previewButton} ${
                                clubhouseJitter === option.value ? styles.previewButtonActive : ''
                              }`}
                            >
                              <span className={styles.previewLabel}>{option.label}</span>
                            </button>
                          </Tooltip>
                        ))}
                      </div>
                    </div>

                    <div
                      className={styles.previewGroup}
                      role="group"
                      aria-label="Clubhouse wall labels"
                    >
                      <Tooltip
                        multiline
                        position="bottom"
                        content="Controls how many text labels and badges stay visible on the clubhouse wall versus appearing cleanly on hover."
                      >
                        <span className={styles.previewGroupLabel}>
                          <span>Labels</span>
                        </span>
                      </Tooltip>
                      <div className={styles.previewButtonTrack}>
                        {TROPHY_CLUBHOUSE_LABELS_OPTIONS.map((option) => (
                          <Tooltip
                            key={option.value}
                            multiline
                            position="bottom"
                            content={CLUBHOUSE_LABELS_TOOLTIPS[option.value]}
                          >
                            <button
                              type="button"
                              aria-pressed={clubhouseLabels === option.value}
                              onClick={() => handleClubhouseLabelsChange(option.value)}
                              className={`${styles.previewButton} ${
                                clubhouseLabels === option.value ? styles.previewButtonActive : ''
                              }`}
                            >
                              <span className={styles.previewLabel}>{option.label}</span>
                            </button>
                          </Tooltip>
                        ))}
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <div className={styles.previewGroup} role="group" aria-label="Icon style">
                      <Tooltip
                        multiline
                        position="bottom"
                        content="Controls how ornate the trophy and dentistry emblems look across Gold, Silver, and Bronze."
                      >
                        <span className={styles.previewGroupLabel}>
                          <span>Icons</span>
                        </span>
                      </Tooltip>
                      <div className={styles.previewButtonTrack}>
                        {TROPHY_ICON_STYLE_OPTIONS.map((option) => (
                          <Tooltip
                            key={option.value}
                            multiline
                            position="bottom"
                            content={ICON_STYLE_TOOLTIPS[option.value]}
                          >
                            <button
                              type="button"
                              aria-pressed={iconStyle === option.value}
                              onClick={() => handleIconStyleChange(option.value)}
                              className={`${styles.previewButton} ${
                                iconStyle === option.value ? styles.previewButtonActive : ''
                              }`}
                            >
                              <span className={styles.previewLabel}>{option.label}</span>
                            </button>
                          </Tooltip>
                        ))}
                      </div>
                    </div>

                    <div
                      className={styles.previewGroup}
                      role="group"
                      aria-label="Border and background style"
                    >
                      <Tooltip
                        multiline
                        position="bottom"
                        content="Controls the ornateness of plaque borders, corner trim, and tier framing."
                      >
                        <span className={styles.previewGroupLabel}>
                          <span>Background</span>
                        </span>
                      </Tooltip>
                      <div className={styles.previewButtonTrack}>
                        {TROPHY_BORDER_STYLE_OPTIONS.map((option) => (
                          <Tooltip
                            key={option.value}
                            multiline
                            position="bottom"
                            content={BORDER_STYLE_TOOLTIPS[option.value]}
                          >
                            <button
                              type="button"
                              aria-pressed={borderStyle === option.value}
                              onClick={() => handleBorderStyleChange(option.value)}
                              className={`${styles.previewButton} ${
                                borderStyle === option.value ? styles.previewButtonActive : ''
                              }`}
                            >
                              <span className={styles.previewLabel}>{option.label}</span>
                            </button>
                          </Tooltip>
                        ))}
                      </div>
                    </div>

                    <div
                      className={styles.previewGroup}
                      role="group"
                      aria-label="Surface and gradient style"
                    >
                      <Tooltip
                        multiline
                        position="bottom"
                        content="Adjusts the background surface finish (radial gradient glow, subtle sheen, flat dark, or carbon)."
                      >
                        <span className={styles.previewGroupLabel}>
                          <span>Surface</span>
                        </span>
                      </Tooltip>
                      <div className={styles.previewButtonTrack}>
                        {TROPHY_SURFACE_STYLE_OPTIONS.map((option) => (
                          <Tooltip
                            key={option.value}
                            multiline
                            position="bottom"
                            content={SURFACE_STYLE_TOOLTIPS[option.value]}
                          >
                            <button
                              type="button"
                              aria-pressed={surfaceStyle === option.value}
                              onClick={() => handleSurfaceStyleChange(option.value)}
                              className={`${styles.previewButton} ${
                                surfaceStyle === option.value ? styles.previewButtonActive : ''
                              }`}
                            >
                              <span className={styles.previewLabel}>{option.label}</span>
                            </button>
                          </Tooltip>
                        ))}
                      </div>
                    </div>

                    {viewMode === 'plaques' ? (
                      <div
                        className={styles.previewGroup}
                        role="group"
                        aria-label="Special events layout"
                      >
                        <Tooltip
                          multiline
                          position="bottom"
                          content="Controls whether major endurance special events get spotlight hero banners or wider plaques."
                        >
                          <span className={styles.previewGroupLabel}>
                            <span>Specials</span>
                          </span>
                        </Tooltip>
                        <div className={styles.previewButtonTrack}>
                          {TROPHY_PLAQUES_SPECIALS_OPTIONS.map((option) => (
                            <Tooltip
                              key={option.value}
                              multiline
                              position="bottom"
                              content={SPECIALS_LAYOUT_TOOLTIPS[option.value]}
                            >
                              <button
                                type="button"
                                aria-pressed={specialsLayout === option.value}
                                onClick={() => handleSpecialsLayoutChange(option.value)}
                                className={`${styles.previewButton} ${
                                  specialsLayout === option.value ? styles.previewButtonActive : ''
                                }`}
                              >
                                <span className={styles.previewLabel}>{option.label}</span>
                              </button>
                            </Tooltip>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <div
                        className={styles.previewGroup}
                        role="group"
                        aria-label="Heritage Wall hero banner"
                      >
                        <Tooltip
                          multiline
                          position="bottom"
                          content="Toggles the featured top spotlight banner for the premier special event in Heritage Wall."
                        >
                          <span className={styles.previewGroupLabel}>
                            <span>Hero</span>
                          </span>
                        </Tooltip>
                        <div className={styles.previewButtonTrack}>
                          <Tooltip
                            multiline
                            position="bottom"
                            content="Show the featured top special-event hero banner above the season list."
                          >
                            <button
                              type="button"
                              aria-pressed={
                                specialsLayout === 'hero-wide' || specialsLayout === 'hero'
                              }
                              onClick={() => handleSpecialsLayoutChange('hero')}
                              className={`${styles.previewButton} ${
                                specialsLayout === 'hero-wide' || specialsLayout === 'hero'
                                  ? styles.previewButtonActive
                                  : ''
                              }`}
                            >
                              <span className={styles.previewLabel}>On</span>
                            </button>
                          </Tooltip>
                          <Tooltip
                            multiline
                            position="bottom"
                            content="Hide the hero banner and show every event in the compact season list."
                          >
                            <button
                              type="button"
                              aria-pressed={specialsLayout === 'none' || specialsLayout === 'wide'}
                              onClick={() => handleSpecialsLayoutChange('none')}
                              className={`${styles.previewButton} ${
                                specialsLayout === 'none' || specialsLayout === 'wide'
                                  ? styles.previewButtonActive
                                  : ''
                              }`}
                            >
                              <span className={styles.previewLabel}>Off</span>
                            </button>
                          </Tooltip>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>

              {isAdmin && (
                <div className={styles.viewOptionsAdminRow}>
                  <span className={styles.viewOptionsAdminLabel}>Admin Tools</span>
                  <div className={styles.viewOptionsAdminControls}>
                    <div
                      className={styles.dataSourceGroup}
                      role="group"
                      aria-label="Trophy Room data source"
                    >
                      <Tooltip
                        multiline
                        position="bottom"
                        content="Render your real synced iRacing race results from the database."
                      >
                        <button
                          type="button"
                          aria-pressed={!effectiveUseSampleData}
                          onClick={() => handleDataSourceChange(false)}
                          className={`${styles.dataSourceButton} ${
                            !effectiveUseSampleData ? styles.dataSourceButtonLiveActive : ''
                          }`}
                        >
                          <Database size={13} aria-hidden="true" />
                          <span>Live DB ({results.length})</span>
                        </button>
                      </Tooltip>
                      <Tooltip
                        multiline
                        position="bottom"
                        content="Preview layouts using 20 diverse sample races across all grid sizes and seasons — does not modify the database."
                      >
                        <button
                          type="button"
                          aria-pressed={effectiveUseSampleData}
                          onClick={() => handleDataSourceChange(true)}
                          className={`${styles.dataSourceButton} ${
                            effectiveUseSampleData ? styles.dataSourceButtonSampleActive : ''
                          }`}
                        >
                          <Sparkles size={13} aria-hidden="true" />
                          <span>Sample Data ({PREVIEW_MOCK_RACE_COUNT})</span>
                        </button>
                      </Tooltip>
                    </div>

                    {viewMode === 'clubhouse' && displayItems.length > 0 && (
                      <Tooltip
                        multiline
                        position="bottom"
                        content="Admin-only Trophy Workshop: inspect wall stats, event-size buckets, bespoke hardware styles, and dual-award pairs."
                      >
                        <button
                          ref={workshopButtonRef}
                          type="button"
                          aria-expanded={showClubhouseWorkshop}
                          aria-controls={
                            showClubhouseWorkshop ? clubhouseWorkshopDrawerId : undefined
                          }
                          onClick={() => setShowClubhouseWorkshop((open) => !open)}
                          className={`${styles.workshopToggleBtn} ${
                            showClubhouseWorkshop ? styles.workshopToggleBtnActive : ''
                          }`}
                        >
                          <Wrench size={13} aria-hidden="true" />
                          <span>{showClubhouseWorkshop ? 'Hide Workshop' : 'Trophy Workshop'}</span>
                        </button>
                      </Tooltip>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          <div className={styles.filtersMetaRow}>
            <p className={styles.resultsSummary} aria-live="polite">
              {toolbarSummary}
            </p>

            {filterResult.hasActiveFilters && (
              <button
                type="button"
                className={styles.resetFiltersButton}
                onClick={handleResetFilters}
              >
                <RotateCcw size={13} aria-hidden="true" />
                <span>Reset filters</span>
              </button>
            )}
          </div>

          {effectiveUseSampleData && (
            <div className={styles.previewSampleNotice} role="status">
              <span className={styles.previewSamplePill}>Sample Preview</span>
              <span>
                Showing {PREVIEW_MOCK_RACE_COUNT} sample trophies for admin layout preview — live
                database untouched
              </span>
            </div>
          )}
        </section>

        {cabinetScopeTotals.hasAny && (
          <section className={styles.cabinetTotals} aria-label="Team cabinet summary">
            <button
              type="button"
              aria-pressed={typeFilter === 'podium' && tierFilter === 'gold'}
              aria-label={`${cabinetScopeTotals.totals.podiumGold} Gold Podiums — filter to Gold Podiums`}
              onClick={() => handleCabinetShortcut('podium', 'gold')}
              title={
                typeFilter === 'podium' && tierFilter === 'gold'
                  ? 'Clear Gold Podiums filter'
                  : 'Filter to Gold Podiums'
              }
              className={`${styles.cabinetStat} ${styles.cabinetStatGold} ${
                typeFilter === 'podium' && tierFilter === 'gold' ? styles.cabinetStatGoldActive : ''
              }`}
            >
              <span className={styles.cabinetStatValue}>
                {cabinetScopeTotals.totals.podiumGold}
              </span>
              <span className={styles.cabinetStatLabel}>Gold Podiums</span>
            </button>
            <button
              type="button"
              aria-pressed={typeFilter === 'podium' && tierFilter === 'silver'}
              aria-label={`${cabinetScopeTotals.totals.podiumSilver} Silver Podiums — filter to Silver & Gold Podiums`}
              onClick={() => handleCabinetShortcut('podium', 'silver')}
              title={
                typeFilter === 'podium' && tierFilter === 'silver'
                  ? 'Clear Silver+ Podiums filter'
                  : 'Filter to Silver & Gold Podiums'
              }
              className={`${styles.cabinetStat} ${styles.cabinetStatSilver} ${
                typeFilter === 'podium' && tierFilter === 'silver'
                  ? styles.cabinetStatSilverActive
                  : ''
              }`}
            >
              <span className={styles.cabinetStatValue}>
                {cabinetScopeTotals.totals.podiumSilver}
              </span>
              <span className={styles.cabinetStatLabel}>Silver Podiums</span>
            </button>
            <button
              type="button"
              aria-pressed={typeFilter === 'podium' && tierFilter === 'all'}
              aria-label={`${cabinetScopeTotals.totals.podiumBronze} Bronze Podiums — filter to All Podiums`}
              onClick={() => handleCabinetShortcut('podium', 'all')}
              title={
                typeFilter === 'podium' && tierFilter === 'all'
                  ? 'Clear Podiums filter'
                  : 'Filter to All Podiums'
              }
              className={`${styles.cabinetStat} ${styles.cabinetStatBronze} ${
                typeFilter === 'podium' && tierFilter === 'all'
                  ? styles.cabinetStatBronzeActive
                  : ''
              }`}
            >
              <span className={styles.cabinetStatValue}>
                {cabinetScopeTotals.totals.podiumBronze}
              </span>
              <span className={styles.cabinetStatLabel}>Bronze Podiums</span>
            </button>
            <button
              type="button"
              aria-pressed={typeFilter === 'dentistry' && tierFilter === 'all'}
              aria-label={`${cabinetScopeTotals.totals.dentistryTotal} Dentistry Awards — filter to Dentistry Awards`}
              onClick={() => handleCabinetShortcut('dentistry', 'all')}
              title={
                typeFilter === 'dentistry' && tierFilter === 'all'
                  ? 'Clear Dentistry Awards filter'
                  : 'Filter to Dentistry Awards'
              }
              className={`${styles.cabinetStat} ${styles.cabinetStatDentistry} ${
                typeFilter === 'dentistry' && tierFilter === 'all'
                  ? styles.cabinetStatDentistryActive
                  : ''
              }`}
            >
              <span className={styles.cabinetStatValue}>
                {cabinetScopeTotals.totals.dentistryTotal}
              </span>
              <span className={styles.cabinetStatLabel}>Dentistry</span>
            </button>
          </section>
        )}

        <div data-tour-target="showcase">
          {displayItems.length > 0 ? (
            renderActiveView()
          ) : (
            <section className={styles.emptyState} aria-label="Empty trophy room">
              <div className={styles.emptyEmblems} aria-hidden="true">
                <PodiumTrophyEmblem
                  tier="GOLD"
                  idSuffix={`${emptyEmblemIdPrefix}-empty-podium`}
                  className={styles.emptyEmblem}
                />
                <DentistryAwardEmblem
                  tier="GOLD"
                  idSuffix={`${emptyEmblemIdPrefix}-empty-dentistry`}
                  className={styles.emptyEmblem}
                />
              </div>
              <h2 className={styles.emptyTitle}>
                {isFilterEmpty
                  ? 'No trophies match your filters'
                  : isPeriodEmpty
                    ? `No trophies on the shelf for ${filter.periodLabel}`
                    : 'No trophies on the shelf yet'}
              </h2>
              <p className={styles.emptyDescription}>
                {isFilterEmpty
                  ? `${timeframeDisplayItems.length} ${timeframeDisplayItems.length === 1 ? 'race is' : 'races are'} available in ${filter.periodLabel}, but none match the active filter combination.`
                  : isPeriodEmpty
                    ? 'No podium finishes or clean-driving Dentistry Awards were recorded during this time period.'
                    : 'Podium finishes and clean-driving Dentistry Awards from completed team races will appear here automatically once official results sync.'}
              </p>
              {isFilterEmpty ? (
                <div className={styles.emptyActions}>
                  <button
                    type="button"
                    onClick={handleResetFilters}
                    className={styles.emptyActionButton}
                  >
                    Reset filters
                  </button>
                  {filter.timeframe !== 'all' && (
                    <Link
                      href={buildResultsTimeframeHref(
                        '/trophy-room',
                        { timeframe: 'all' },
                        extraQueryParams
                      )}
                      onClick={handleBeforeTimeframeNavigate}
                      className={styles.emptySecondaryAction}
                    >
                      View All-Time Trophies
                    </Link>
                  )}
                </div>
              ) : isPeriodEmpty ? (
                <div className={styles.emptyActions}>
                  <Link
                    href={buildResultsTimeframeHref(
                      '/trophy-room',
                      { timeframe: 'all' },
                      extraQueryParams
                    )}
                    onClick={handleBeforeTimeframeNavigate}
                    className={styles.emptyAction}
                  >
                    View All-Time Trophies
                  </Link>
                  {filterResult.hasActiveFilters && (
                    <button
                      type="button"
                      onClick={handleResetFilters}
                      className={styles.emptySecondaryButton}
                    >
                      Reset filters
                    </button>
                  )}
                </div>
              ) : (
                <Link href="/events" className={styles.emptyAction}>
                  Browse Upcoming Events
                </Link>
              )}
            </section>
          )}
        </div>

        <footer className={styles.dentistryFooter} aria-label="Dentistry Award criteria">
          <p className={styles.dentistryFooterText}>
            <strong>Dentistry Awards</strong> celebrate clean driving in finished, non-disqualified
            team races: <strong>Gold ≤ {DENTISTRY_THRESHOLDS.GOLD}x/hr</strong> ·{' '}
            <strong>Silver ≤ {DENTISTRY_THRESHOLDS.SILVER}x/hr</strong> ·{' '}
            <strong>Bronze ≤ {DENTISTRY_THRESHOLDS.BRONZE}x/hr</strong> (race duration rounded up to
            the nearest 5 min).
          </p>
        </footer>
      </div>

      <TrophyRoomTour
        open={tourOpen}
        stepIndex={tourStep}
        focusOnOpen={tourFocusOnOpen}
        onStepChange={setTourStep}
        onClose={handleCloseTour}
      />

      <TrophySpotlightModal
        item={inspectedItem}
        timeZone={viewerTimeZone}
        viewerCustomerId={viewerCustomerId}
        iconStyle={iconStyle}
        surfaceStyle={surfaceStyle}
        currentIndex={inspectedIndex}
        totalCount={inspectedIndex >= 0 ? displayItems.length : 0}
        onNavigatePrevious={handleNavigatePrevious}
        onNavigateNext={handleNavigateNext}
        onClose={handleCloseModal}
      />
    </div>
  )
}
