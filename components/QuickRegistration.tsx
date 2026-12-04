'use client'

import { useActionState, useState, useEffect, useRef } from 'react'
import { registerForRace } from '@/app/actions'
import { ChevronDown, AlertTriangle } from 'lucide-react'
import styles from './QuickRegistration.module.css'
import { isLicenseEligible, getLicenseForGroup, LicenseLevel } from '@/lib/utils'
import LoadingOverlay from './LoadingOverlay'
import PortalDropdown from './PortalDropdown'

interface Props {
  raceId: string
  carClasses: { id: string; name: string; shortName: string }[]
  compact?: boolean
  onDropdownToggle?: (open: boolean) => void
  eventId?: string
  eventLicenseGroup?: number | null
  userLicenseLevel?: LicenseLevel | null
  isOnIracingTeam?: boolean
}

type State = {
  message: string
  errors?: Record<string, string[]>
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
}: Props) {
  const [isOpen, setIsOpen] = useState(false)
  const [state, formAction, isPending] = useActionState(registerForRace, initialState)
  const [showWarning, setShowWarning] = useState(false)
  const [warningType, setWarningType] = useState<'license' | 'team' | null>(null)
  const [pendingClassId, setPendingClassId] = useState<string | null>(null)
  const dropdownRef = useRef<HTMLDivElement>(null)
  const formRef = useRef<HTMLFormElement>(null)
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
    let nextWarningType: 'license' | 'team' | null = null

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
        nextWarningType = 'license'
      }
    }

    // Check if user is on any iRacing team from synced team-member data.
    if (!nextWarningType && isOnIracingTeam === false) {
      nextWarningType = 'team'
    }

    if (nextWarningType) {
      setPendingClassId(classId)
      setWarningType(nextWarningType)
      setShowWarning(true)
      return
    }

    checkEligibilityAndSubmit(classId)
  }

  const handleCancelWarning = () => {
    setShowWarning(false)
    setWarningType(null)
    setPendingClassId(null)
  }

  const handleContinueRegistration = () => {
    setShowWarning(false)
    setWarningType(null)
    if (pendingClassId) {
      checkEligibilityAndSubmit(pendingClassId)
      setPendingClassId(null)
    }
  }

  return (
    <div className={compact ? styles.compactContainer : styles.container}>
      <form action={formAction} ref={formRef}>
        <input type="hidden" name="raceId" value={raceId} />
        <input type="hidden" name="carClassId" />
      </form>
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
              onClick={() => handleSelect(cc.id)}
            >
              {cc.shortName || cc.name}
            </button>
          ))}
        </PortalDropdown>
      </div>

      {state?.message && state.message !== 'Success' && (
        <p className={styles.errorMessage}>{state.message}</p>
      )}

      {isPending && <LoadingOverlay message="Registering..." />}

      {showWarning && (
        <div className={styles.warningOverlay} role="dialog" aria-modal="true">
          <div className={styles.warningDialog}>
            <div className={styles.warningHeader}>
              <AlertTriangle size={24} color="#f59e0b" />
              <h3>
                {warningType === 'team' ? 'Missing from iRacing Team' : 'Ineligible for Race'}
              </h3>
            </div>
            <div className={styles.warningBody}>
              {warningType === 'team' ? (
                <>
                  <p>
                    You are not currently listed in some or all of the community iRacing teams. You
                    can still register for races, but your team would not be able to register you in
                    iRacing when the event registration opens, unless this is resolved.
                  </p>
                  <p>Please contact an admin to be added to the team.</p>
                </>
              ) : (
                <p>
                  You do not meet the license requirements for this race. You can still register,
                  but you may not be eligible to participate in the official event.
                </p>
              )}
            </div>
            <div className={styles.warningActions}>
              <button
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
        </div>
      )}
    </div>
  )
}
