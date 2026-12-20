'use client'

import { useActionState, useState, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { registerForRace } from '@/app/actions'
import { ChevronDown, AlertTriangle, Clock } from 'lucide-react'
import styles from './QuickRegistration.module.css'
import {
  isLicenseEligible,
  getLicenseForGroup,
  getSeriesNameOnly,
  type LicenseLevel,
} from '@/lib/utils'
import { formatOverlapTimeRange, type OverlappingRaceInfo } from '@/lib/registration-utils'
import { useTimeZone } from './TimeZoneProvider'
import OverlapWarningBanner from './OverlapWarningBanner'
import LoadingOverlay from './LoadingOverlay'
import { getCarClassDisplayName, getCarClassHoverTitle } from '@/lib/car-class-utils'
import PortalDropdown from './PortalDropdown'

interface Props {
  raceId: string
  carClasses: { id: string; name: string; shortName: string; alias?: string | null }[]
  compact?: boolean
  onDropdownToggle?: (open: boolean) => void
  eventId?: string
  eventLicenseGroup?: number | null
  userLicenseLevel?: LicenseLevel | null
  isOnIracingTeam?: boolean
  overlappingRaces?: OverlappingRaceInfo[]
  showOverlapBanner?: boolean
}

type WarningKind = 'license' | 'team' | 'overlap'

type State = {
  message: string
  errors?: Record<string, string[]>
  overlappingRaces?: OverlappingRaceInfo[]
}

const initialState: State = {
  message: '',
}

export default function QuickRegistration({
  raceId,
  carClasses,
  compact = false,
  onDropdownToggle,
  eventId,
  eventLicenseGroup,
  userLicenseLevel,
  isOnIracingTeam,
  overlappingRaces = [],
  showOverlapBanner = true,
}: Props) {
  const { timeZone } = useTimeZone()
  const [isOpen, setIsOpen] = useState(false)
  const [state, formAction, isPending] = useActionState(registerForRace, initialState)
  const [showWarning, setShowWarning] = useState(false)
  const [activeWarnings, setActiveWarnings] = useState<WarningKind[]>([])
  const [pendingClassId, setPendingClassId] = useState<string | null>(null)
  const dropdownRef = useRef<HTMLDivElement>(null)
  const formRef = useRef<HTMLFormElement>(null)
  const cancelButtonRef = useRef<HTMLButtonElement>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const onDropdownToggleRef = useRef(onDropdownToggle)

  useEffect(() => {
    onDropdownToggleRef.current = onDropdownToggle
  }, [onDropdownToggle])

  useEffect(() => {
    return () => {
      onDropdownToggleRef.current?.(false)
    }
  }, [])

  useEffect(() => {
    onDropdownToggle?.(isOpen)
  }, [isOpen, onDropdownToggle])

  useEffect(() => {
    if (!showWarning) return

    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    cancelButtonRef.current?.focus()

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return
      event.preventDefault()
      event.stopPropagation()
      setShowWarning(false)
      setActiveWarnings([])
      setPendingClassId(null)
    }
    document.addEventListener('keydown', handleKeyDown, true)
    return () => {
      document.removeEventListener('keydown', handleKeyDown, true)
      previousFocusRef.current?.focus()
      previousFocusRef.current = null
    }
  }, [showWarning])

  const checkEligibilityAndSubmit = (classId: string) => {
    if (formRef.current) {
      const input = formRef.current.querySelector('input[name="carClassId"]') as HTMLInputElement
      if (input) {
        input.value = classId
        formRef.current.requestSubmit()
      }
    }
  }

  const handleSelect = (classId: string) => {
    setIsOpen(false)
    const nextWarnings: WarningKind[] = []

    // Check eligibility if we have the necessary information
    if (
      eventId &&
      eventLicenseGroup !== undefined &&
      eventLicenseGroup !== null &&
      userLicenseLevel !== null &&
      userLicenseLevel !== undefined
    ) {
      const eventLicense = getLicenseForGroup(eventLicenseGroup)
      const isEligible = isLicenseEligible(userLicenseLevel, eventLicense)

      if (!isEligible) {
        nextWarnings.push('license')
      }
    }

    // Check if user is on any iRacing team from synced team-member data.
    if (isOnIracingTeam === false) {
      nextWarnings.push('team')
    }

    // Check if this timeslot overlaps with another race the driver is already registered for.
    if (overlappingRaces.length > 0) {
      nextWarnings.push('overlap')
    }

    if (nextWarnings.length > 0) {
      setPendingClassId(classId)
      setActiveWarnings(nextWarnings)
      setShowWarning(true)
      return
    }

    checkEligibilityAndSubmit(classId)
  }

  const handleCancelWarning = () => {
    setShowWarning(false)
    setActiveWarnings([])
    setPendingClassId(null)
  }

  const handleContinueRegistration = () => {
    setShowWarning(false)
    setActiveWarnings([])
    if (pendingClassId) {
      checkEligibilityAndSubmit(pendingClassId)
      setPendingClassId(null)
    }
  }

  const warningTitle =
    activeWarnings.length > 1
      ? 'Registration Warnings'
      : activeWarnings[0] === 'overlap'
        ? 'Overlapping Race Registration'
        : activeWarnings[0] === 'team'
          ? 'Missing from iRacing Team'
          : 'Ineligible for Race'

  const serverOverlaps = state?.message === 'Success' ? (state.overlappingRaces ?? []) : []

  return (
    <div className={compact ? styles.compactContainer : styles.container}>
      <form action={formAction} ref={formRef}>
        <input type="hidden" name="raceId" value={raceId} />
        <input type="hidden" name="carClassId" />
      </form>
      {showOverlapBanner && overlappingRaces.length > 0 && (
        <OverlapWarningBanner
          overlappingRaces={overlappingRaces}
          variant="pre-register"
          className={styles.overlapBannerSpacing}
        />
      )}
      <div className={styles.dropdownWrapper} ref={dropdownRef}>
        <button
          type="button"
          className={styles.registerButton}
          onClick={() => setIsOpen((prev) => !prev)}
          disabled={isPending}
          aria-expanded={isOpen && !isPending}
          aria-haspopup="menu"
        >
          {isPending ? 'Registering...' : 'Register'} <ChevronDown size={14} />
        </button>
        <PortalDropdown
          isOpen={isOpen && !isPending}
          anchorRef={dropdownRef}
          onClose={() => setIsOpen(false)}
          className={styles.dropdown}
          upClassName={styles.dropdownUp}
          matchWidth
          offset={8}
          flipThreshold={220}
        >
          <div className={styles.dropdownHeader}>Select Car Class</div>
          {carClasses.map((cc) => (
            <button
              key={cc.id}
              type="button"
              className={styles.dropdownItem}
              title={getCarClassHoverTitle(cc)}
              onClick={() => handleSelect(cc.id)}
            >
              {getCarClassDisplayName(cc)}
            </button>
          ))}
        </PortalDropdown>
      </div>

      {state?.message && state.message !== 'Success' && (
        <p className={styles.errorMessage}>{state.message}</p>
      )}

      {showOverlapBanner && serverOverlaps.length > 0 && (
        <OverlapWarningBanner
          overlappingRaces={serverOverlaps}
          variant="registered"
          className={styles.serverOverlapSpacing}
        />
      )}

      {isPending && <LoadingOverlay message="Registering..." />}

      {showWarning &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className={styles.warningOverlay}
            onClick={handleCancelWarning}
            role="dialog"
            aria-modal="true"
            aria-label={warningTitle}
          >
            <div className={styles.warningDialog} onClick={(event) => event.stopPropagation()}>
              <div className={styles.warningHeader}>
                <AlertTriangle size={24} color="#f59e0b" aria-hidden="true" />
                <h3>{warningTitle}</h3>
              </div>
              <div className={styles.warningBody}>
                {activeWarnings.includes('overlap') && (
                  <div className={styles.warningSection}>
                    <p>
                      This timeslot overlaps with{' '}
                      {overlappingRaces.length === 1
                        ? 'another race you are already registered for'
                        : `${overlappingRaces.length} races you are already registered for`}
                      . You can still register if this overlap is intentional.
                    </p>
                    <ul className={styles.overlapDialogList}>
                      {overlappingRaces.map((overlap) => (
                        <li key={overlap.raceId} className={styles.overlapDialogItem}>
                          <span className={styles.overlapDialogEventName}>
                            {getSeriesNameOnly(overlap.eventName)}
                          </span>
                          <span className={styles.overlapDialogTime} suppressHydrationWarning>
                            <Clock size={12} aria-hidden="true" />
                            {formatOverlapTimeRange(overlap.startTime, overlap.endTime, timeZone)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {activeWarnings.includes('team') && (
                  <div className={styles.warningSection}>
                    <p>
                      You are not currently listed in some or all of the community iRacing teams.
                      You can still register for races, but your team would not be able to register
                      you in iRacing when the event registration opens, unless this is resolved.
                    </p>
                    <p>Please contact an admin to be added to the team.</p>
                  </div>
                )}
                {activeWarnings.includes('license') && (
                  <div className={styles.warningSection}>
                    <p>
                      You do not meet the license requirements for this race. You can still
                      register, but you may not be eligible to participate in the official event.
                    </p>
                  </div>
                )}
              </div>
              <div className={styles.warningActions}>
                <button
                  ref={cancelButtonRef}
                  type="button"
                  className={styles.warningCancelButton}
                  onClick={handleCancelWarning}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className={styles.warningContinueButton}
                  onClick={handleContinueRegistration}
                >
                  Continue Anyway
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  )
}
