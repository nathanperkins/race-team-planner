'use client'

import Image from 'next/image'
import { useEffect, useId, useRef, useState } from 'react'
import { ArrowLeft, Plus, Search } from 'lucide-react'
import { adminRegisterDriver } from '@/app/actions'
import { getCarClassDisplayName } from '@/lib/car-class-utils'
import styles from './AdminDriverSearch.module.css'
import LoadingOverlay from './LoadingOverlay'
import PortalDropdown from './PortalDropdown'
import Tooltip from './Tooltip'

const ALL_DRIVERS_REGISTERED_TOOLTIP = 'All drivers are already registered for this race'
const CLASS_SEARCH_THRESHOLD = 5

interface Driver {
  id: string
  name: string | null
  image: string | null
  iracingCustomerId?: number | null
  isManual?: boolean
}

interface CarClassOption {
  id: string
  name: string
  shortName: string
  alias?: string | null
}

interface Props {
  raceId: string
  registeredUserIds: string[]
  allDrivers: Driver[]
  defaultCarClassId: string
  carClasses?: CarClassOption[]
  buttonLabel?: string
  onDropdownToggle?: (open: boolean) => void
  onSelectDriver?: (driver: Driver, carClassId: string) => void
  onSuccess?: (payload: {
    message: string
    registration?: {
      id: string
      userId: string | null
      manualDriverId: string | null
      carClass: { id: string; name: string; shortName: string; alias?: string | null }
      team?: { id: string; name: string } | null
      manualDriver?: { id: string; name: string; irating: number; image: string | null } | null
      user?: {
        name: string | null
        image: string | null
        iracingCustomerId?: number | null
        racerStats: Array<{
          category: string
          categoryId: number
          irating: number
          safetyRating: number
          groupName: string
        }>
      } | null
    } | null
  }) => void
}

export default function AdminDriverSearch({
  raceId,
  registeredUserIds,
  allDrivers,
  defaultCarClassId,
  carClasses,
  buttonLabel = 'Add Driver',
  onDropdownToggle,
  onSelectDriver,
  onSuccess,
}: Props) {
  const [isOpen, setIsOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [pendingDriver, setPendingDriver] = useState<Driver | null>(null)
  const [classSearchQuery, setClassSearchQuery] = useState('')
  const [errorMessage, setErrorMessage] = useState('')
  const [isPending, setIsPending] = useState(false)
  const tooltipId = useId()
  const dropdownRef = useRef<HTMLDivElement>(null)
  const onDropdownToggleRef = useRef(onDropdownToggle)

  useEffect(() => {
    onDropdownToggleRef.current = onDropdownToggle
  }, [onDropdownToggle])

  useEffect(() => {
    return () => {
      onDropdownToggleRef.current?.(false)
    }
  }, [])

  const requiresClassSelection = Boolean(carClasses && carClasses.length > 1)

  // Filter drivers not yet registered
  const unregisteredDrivers = allDrivers.filter((d) => !registeredUserIds.includes(d.id))
  const allDriversRegistered = unregisteredDrivers.length === 0
  if (allDriversRegistered && isOpen) {
    setIsOpen(false)
    setPendingDriver(null)
    setClassSearchQuery('')
  }
  const isDropdownOpen = isOpen && !allDriversRegistered

  const closeDropdown = () => {
    setIsOpen(false)
    setPendingDriver(null)
    setClassSearchQuery('')
  }

  // Filter by search query
  const filteredDrivers = unregisteredDrivers.filter((d) =>
    d.name?.toLowerCase().includes(searchQuery.toLowerCase())
  )

  const trimmedClassQuery = classSearchQuery.trim().toLowerCase()
  const filteredCarClasses = (carClasses ?? []).filter((cc) => {
    if (!trimmedClassQuery) return true
    return (
      (cc.alias?.toLowerCase().includes(trimmedClassQuery) ?? false) ||
      cc.shortName.toLowerCase().includes(trimmedClassQuery) ||
      cc.name.toLowerCase().includes(trimmedClassQuery)
    )
  })

  useEffect(() => {
    onDropdownToggle?.(isDropdownOpen)
  }, [isDropdownOpen, onDropdownToggle])

  const registerDriverWithClass = async (driver: Driver, carClassId: string) => {
    try {
      if (onSelectDriver) {
        closeDropdown()
        setSearchQuery('')
        onSelectDriver(driver, carClassId)
        return
      }
      closeDropdown()
      setSearchQuery('')
      setIsPending(true)

      const formData = new FormData()
      formData.append('raceId', raceId)
      formData.append('userId', driver.id)
      formData.append('carClassId', carClassId)

      const result = await adminRegisterDriver({ message: '', timestamp: 0 }, formData)

      if (result.message === 'Success') {
        onSuccess?.({
          message: `${driver.name || 'Driver'} Added!`,
          registration: result.registration ?? null,
        })
      } else {
        setErrorMessage(result.message)
        setTimeout(() => setErrorMessage(''), 3000)
      }
    } catch {
      setErrorMessage('Failed to register driver')
      setTimeout(() => setErrorMessage(''), 3000)
    } finally {
      setIsPending(false)
    }
  }

  const handleSelectDriver = (driver: Driver) => {
    if (requiresClassSelection) {
      setPendingDriver(driver)
      setClassSearchQuery('')
      return
    }
    void registerDriverWithClass(driver, defaultCarClassId)
  }

  const showClassStep = requiresClassSelection && pendingDriver !== null

  return (
    <>
      {isPending && <LoadingOverlay message="Adding driver..." />}
      <div
        className={`${styles.container} ${allDriversRegistered ? styles.disabledContainer : ''}`}
        ref={dropdownRef}
      >
        <Tooltip
          id={tooltipId}
          content={ALL_DRIVERS_REGISTERED_TOOLTIP}
          disabled={!allDriversRegistered}
          multiline
          fullWidth
        >
          <button
            type="button"
            className={styles.searchButton}
            aria-disabled={allDriversRegistered || undefined}
            aria-describedby={allDriversRegistered ? tooltipId : undefined}
            onClick={() => {
              if (allDriversRegistered) return
              if (isOpen) {
                closeDropdown()
              } else {
                setIsOpen(true)
              }
            }}
          >
            <Plus size={16} />
            {buttonLabel}
          </button>
        </Tooltip>

        <PortalDropdown
          isOpen={isDropdownOpen}
          anchorRef={dropdownRef}
          onClose={closeDropdown}
          className={styles.dropdown}
          upClassName={styles.dropdownUp}
          matchWidth
          minWidth={320}
          offset={8}
          flipThreshold={220}
          scrollable={false}
        >
          {showClassStep && pendingDriver ? (
            <>
              <div className={styles.stepHeader}>
                <button
                  type="button"
                  className={styles.backButton}
                  aria-label="Back to driver list"
                  onClick={() => {
                    setPendingDriver(null)
                    setClassSearchQuery('')
                  }}
                >
                  <ArrowLeft size={16} />
                </button>
                <Image
                  src={
                    pendingDriver.image ||
                    `https://api.dicebear.com/9.x/avataaars/png?seed=${pendingDriver.name}`
                  }
                  alt={pendingDriver.name || 'User'}
                  className={styles.stepAvatar}
                  width={24}
                  height={24}
                />
                <div className={styles.stepTitleGroup}>
                  <span className={styles.stepDriverName}>{pendingDriver.name || 'Driver'}</span>
                  <span className={styles.stepSubtitle}>Select car class</span>
                </div>
              </div>

              {(carClasses?.length ?? 0) > CLASS_SEARCH_THRESHOLD && (
                <div className={styles.searchInputWrapper}>
                  <Search size={16} className={styles.searchIcon} />
                  <input
                    type="text"
                    className={styles.searchInput}
                    placeholder="Search car classes..."
                    value={classSearchQuery}
                    onChange={(e) => setClassSearchQuery(e.target.value)}
                    autoFocus
                  />
                </div>
              )}

              <div className={styles.driverList} role="group" aria-label="Car classes">
                {filteredCarClasses.length === 0 ? (
                  <div className={styles.noResults}>No car classes match your search</div>
                ) : (
                  filteredCarClasses.map((cc) => {
                    const shortLabel = getCarClassDisplayName(cc)
                    const showFullName = Boolean(cc.name && cc.name !== shortLabel)
                    return (
                      <button
                        key={cc.id}
                        type="button"
                        className={styles.classItem}
                        onClick={() => void registerDriverWithClass(pendingDriver, cc.id)}
                      >
                        <span className={styles.classShortName}>{shortLabel}</span>
                        {showFullName && <span className={styles.classFullName}>{cc.name}</span>}
                      </button>
                    )
                  })
                )}
              </div>
            </>
          ) : (
            <>
              <div className={styles.searchInputWrapper}>
                <Search size={16} className={styles.searchIcon} />
                <input
                  type="text"
                  className={styles.searchInput}
                  placeholder="Search drivers..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  autoFocus
                />
              </div>

              <div className={styles.driverList}>
                {filteredDrivers.length === 0 ? (
                  <div className={styles.noResults}>
                    {searchQuery ? 'No drivers match your search' : 'No available drivers'}
                  </div>
                ) : (
                  filteredDrivers.map((driver) => (
                    <button
                      key={driver.id}
                      type="button"
                      className={styles.driverItem}
                      onClick={() => handleSelectDriver(driver)}
                    >
                      <Image
                        src={
                          driver.image ||
                          `https://api.dicebear.com/9.x/avataaars/png?seed=${driver.name}`
                        }
                        alt={driver.name || 'User'}
                        className={styles.avatar}
                        width={32}
                        height={32}
                      />
                      <span className={styles.driverName}>{driver.name}</span>
                    </button>
                  ))
                )}
              </div>
            </>
          )}
        </PortalDropdown>

        {errorMessage && <div className={styles.errorMessage}>{errorMessage}</div>}
      </div>
    </>
  )
}
