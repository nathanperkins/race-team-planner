'use client'

import Image from 'next/image'
import { useEffect, useId, useRef, useState, type CSSProperties } from 'react'
import { Search, Plus } from 'lucide-react'
import { adminRegisterDriver } from '@/app/actions'
import styles from './AdminDriverSearch.module.css'
import LoadingOverlay from './LoadingOverlay'
import Tooltip from './Tooltip'

const ALL_DRIVERS_REGISTERED_TOOLTIP = 'All drivers are already registered for this race'

interface Driver {
  id: string
  name: string | null
  image: string | null
  iracingCustomerId?: number | null
}

interface Props {
  raceId: string
  registeredUserIds: string[]
  allDrivers: Driver[]
  defaultCarClassId: string
  buttonLabel?: string
  onDropdownToggle?: (open: boolean) => void
  onSelectDriver?: (driver: Driver) => void
  onSuccess?: (payload: {
    message: string
    registration?: {
      id: string
      userId: string | null
      manualDriverId: string | null
      carClass: { id: string; name: string; shortName: string }
      team?: { id: string; name: string } | null
      manualDriver?: { id: string; name: string; irating: number; image: string | null } | null
      user?: {
        name: string | null
        image: string | null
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
  buttonLabel = 'Add Driver',
  onDropdownToggle,
  onSelectDriver,
  onSuccess,
}: Props) {
  const [isOpen, setIsOpen] = useState(false)
  const [openDirection, setOpenDirection] = useState<'down' | 'up'>('down')
  const [dropdownStyle, setDropdownStyle] = useState<CSSProperties | undefined>(undefined)
  const [searchQuery, setSearchQuery] = useState('')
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

  // Filter drivers not yet registered
  const unregisteredDrivers = allDrivers.filter((d) => !registeredUserIds.includes(d.id))
  const allDriversRegistered = unregisteredDrivers.length === 0
  if (allDriversRegistered && isOpen) {
    setIsOpen(false)
  }
  const isDropdownOpen = isOpen && !allDriversRegistered

  // Filter by search query
  const filteredDrivers = unregisteredDrivers.filter((d) =>
    d.name?.toLowerCase().includes(searchQuery.toLowerCase())
  )

  const computeOpenDirection = () => {
    const rect = dropdownRef.current?.getBoundingClientRect()
    if (!rect) return
    const threshold = 220
    const shouldOpenUp = rect.bottom > window.innerHeight - threshold
    setOpenDirection(shouldOpenUp ? 'up' : 'down')
    const minDropdownWidth = 320
    const desiredWidth = Math.max(rect.width, minDropdownWidth)
    const maxWidth = window.innerWidth - 16
    const width = Math.min(desiredWidth, maxWidth)
    const left = Math.min(Math.max(8, rect.left), Math.max(8, window.innerWidth - width - 8))
    if (shouldOpenUp) {
      setDropdownStyle({
        position: 'fixed',
        left,
        width,
        bottom: Math.max(8, window.innerHeight - rect.top + 8),
      })
    } else {
      setDropdownStyle({
        position: 'fixed',
        left,
        width,
        top: Math.min(window.innerHeight - 8, rect.bottom + 8),
      })
    }
  }

  // Close dropdown when clicking outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  useEffect(() => {
    if (!isDropdownOpen) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return
      event.preventDefault()
      event.stopPropagation()
      setIsOpen(false)
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isDropdownOpen])

  useEffect(() => {
    if (!isDropdownOpen) return
    window.addEventListener('resize', computeOpenDirection)
    window.addEventListener('scroll', computeOpenDirection, true)
    return () => {
      window.removeEventListener('resize', computeOpenDirection)
      window.removeEventListener('scroll', computeOpenDirection, true)
    }
  }, [isDropdownOpen])

  useEffect(() => {
    onDropdownToggle?.(isDropdownOpen)
  }, [isDropdownOpen, onDropdownToggle])

  // Handle driver selection
  const handleSelectDriver = async (driver: Driver) => {
    try {
      if (onSelectDriver) {
        setIsOpen(false)
        setSearchQuery('')
        onSelectDriver(driver)
        return
      }
      setIsOpen(false)
      setSearchQuery('')
      setIsPending(true)

      const formData = new FormData()
      formData.append('raceId', raceId)
      formData.append('userId', driver.id)
      formData.append('carClassId', defaultCarClassId)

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
              const next = !isOpen
              if (next) {
                computeOpenDirection()
              }
              setIsOpen(next)
            }}
          >
            <Plus size={16} />
            {buttonLabel}
          </button>
        </Tooltip>

        {isDropdownOpen && (
          <div
            className={`${styles.dropdown} ${openDirection === 'up' ? styles.dropdownUp : ''}`}
            style={dropdownStyle}
          >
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
          </div>
        )}

        {errorMessage && <div className={styles.errorMessage}>{errorMessage}</div>}
      </div>
    </>
  )
}
