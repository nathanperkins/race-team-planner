'use client'

import { useRouter, usePathname, useSearchParams } from 'next/navigation'
import { useCallback, useState, useRef, useEffect, useMemo } from 'react'
import { Filter, ChevronDown, ChevronUp, X } from 'lucide-react'
import Tooltip from '@/components/Tooltip'
import {
  buildGroupedCarClassFilterOptions,
  resolveCarClassFilterSelection,
} from '@/lib/car-class-utils'
import { DEFAULT_EVENT_SORT, EVENT_SORT_OPTIONS, parseEventSort } from '@/lib/event-sort'
import styles from './EventFilters.module.css'

interface EventFiltersProps {
  carClasses: { id: string; name: string; shortName: string; alias?: string | null }[]
  racers: { id: string; name: string | null }[]
  currentFilters: {
    registrations?: string
    carClass?: string
    racer?: string
    from?: string
    to?: string
    name?: string
    eligible?: string
    sort?: string
  }
}

export default function EventFilters({ carClasses, racers, currentFilters }: EventFiltersProps) {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const [nameFilter, setNameFilter] = useState(currentFilters.name || '')
  const [isExpanded, setIsExpanded] = useState(false)
  const currentSort = parseEventSort(currentFilters.sort)
  const groupedCarClasses = useMemo(
    () => buildGroupedCarClassFilterOptions(carClasses),
    [carClasses]
  )
  const selectedCarClassValue = useMemo(
    () => resolveCarClassFilterSelection(carClasses, currentFilters.carClass).selectedValue,
    [carClasses, currentFilters.carClass]
  )

  const createQueryString = useCallback(
    (name: string, value: string) => {
      const params = new URLSearchParams(searchParams.toString())
      if (value) {
        params.set(name, value)
        if (name === 'to') {
          params.delete('days')
        }
      } else {
        params.delete(name)
      }
      return params.toString()
    },
    [searchParams]
  )

  const handleFilterChange = useCallback(
    (name: string, value: string) => {
      const query = createQueryString(name, value)
      router.push(query ? `${pathname}?${query}` : pathname)
    },
    [router, pathname, createQueryString]
  )

  // Debounce name filter changes
  useEffect(() => {
    const timer = setTimeout(() => {
      if (nameFilter !== (currentFilters.name || '')) {
        handleFilterChange('name', nameFilter)
      }
    }, 500)
    return () => clearTimeout(timer)
  }, [nameFilter, currentFilters.name, handleFilterChange])

  const [isRacerDropdownOpen, setIsRacerDropdownOpen] = useState(false)
  const dropdownRef = useRef<HTMLDivElement>(null)

  // Close dropdown when clicking outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsRacerDropdownOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [dropdownRef])

  const activeFilterCount = [
    currentFilters.registrations,
    currentFilters.carClass,
    currentFilters.racer,
    currentFilters.from,
    currentFilters.to,
    currentFilters.name,
    currentFilters.eligible,
    currentSort !== DEFAULT_EVENT_SORT ? currentSort : null,
  ].filter(Boolean).length

  return (
    <div className={styles.filterBar}>
      <button className={styles.mobileToggleButton} onClick={() => setIsExpanded(!isExpanded)}>
        <div className={styles.mobileToggleButtonLabel}>
          <Filter size={18} />
          <span>Filters</span>
          {activeFilterCount > 0 && <span className={styles.filterBadge}>{activeFilterCount}</span>}
        </div>
        {isExpanded ? <ChevronUp size={20} /> : <ChevronDown size={20} />}
      </button>

      <div className={`${styles.filterContent} ${isExpanded ? styles.isExpanded : ''}`}>
        <div className={styles.filterGroup}>
          <Tooltip content="Show only events where you meet the license requirements." multiline>
            <label htmlFor="eligible" className={styles.filterLabel}>
              Eligible
            </label>
          </Tooltip>
          <input
            id="eligible"
            type="checkbox"
            className={styles.filterCheckbox}
            checked={currentFilters.eligible === 'true'}
            onChange={(e) => handleFilterChange('eligible', e.target.checked ? 'true' : '')}
          />
        </div>

        <div className={styles.filterGroup}>
          <Tooltip content="Filter by event name or track." multiline>
            <label htmlFor="name" className={styles.filterLabel}>
              Event / Track
            </label>
          </Tooltip>
          <input
            id="name"
            type="text"
            className={styles.filterInput}
            placeholder="Search events or tracks..."
            value={nameFilter}
            onChange={(e) => setNameFilter(e.target.value)}
          />
        </div>

        <div className={styles.filterGroup}>
          <Tooltip content="Show only events with or without active registrations." multiline>
            <label htmlFor="registrations" className={styles.filterLabel}>
              Registrations
            </label>
          </Tooltip>
          <select
            id="registrations"
            className={styles.filterSelect}
            value={currentFilters.registrations || ''}
            onChange={(e) => handleFilterChange('registrations', e.target.value)}
          >
            <option value="">All Events</option>
            <option value="any">Any Registrations</option>
            <option value="mine">My Registrations</option>
            <option value="none">No Registrations</option>
          </select>
        </div>

        <div className={styles.filterGroup}>
          <Tooltip content="Filter by car class (e.g., GT3, LMP2)." multiline>
            <label htmlFor="carClass" className={styles.filterLabel}>
              Car Class
            </label>
          </Tooltip>
          <Tooltip
            content="No car classes available to filter."
            disabled={groupedCarClasses.length > 0}
            className={styles.controlTooltip}
          >
            <select
              id="carClass"
              className={styles.filterSelect}
              value={selectedCarClassValue}
              disabled={groupedCarClasses.length === 0}
              onChange={(e) => handleFilterChange('carClass', e.target.value)}
            >
              <option value="">
                {groupedCarClasses.length === 0 ? 'No Classes' : 'All Classes'}
              </option>
              {groupedCarClasses.map((option) => (
                <option key={option.value} value={option.value} title={option.hoverTitle}>
                  {option.label}
                </option>
              ))}
            </select>
          </Tooltip>
        </div>

        <div className={styles.filterGroup}>
          <Tooltip content="Shows events where ALL selected racers are registered." multiline>
            <label htmlFor="racer" className={styles.filterLabel}>
              Racers
            </label>
          </Tooltip>
          <div className={styles.relative} ref={dropdownRef}>
            <Tooltip
              content="No registered racers available to filter."
              disabled={racers.length > 0}
              className={styles.controlTooltip}
            >
              <button
                id="racer"
                type="button"
                className={styles.filterSelect}
                disabled={racers.length === 0}
                onClick={() => {
                  if (racers.length > 0) {
                    setIsRacerDropdownOpen(!isRacerDropdownOpen)
                  }
                }}
                style={{
                  minWidth: '150px',
                  textAlign: 'left',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}
              >
                {currentFilters.racer
                  ? `${currentFilters.racer.split(',').length} Selected`
                  : racers.length === 0
                    ? 'No Racers'
                    : 'All Racers'}
                <ChevronDown size={14} style={{ opacity: 0.5 }} />
              </button>
            </Tooltip>

            {racers.length > 0 && isRacerDropdownOpen && (
              <div className={styles.multiSelectDropdown}>
                {racers.map((racer) => {
                  const selectedRacers = currentFilters.racer ? currentFilters.racer.split(',') : []
                  const isSelected = selectedRacers.includes(racer.id)

                  return (
                    <label key={racer.id} className={styles.multiSelectItem}>
                      <input
                        type="checkbox"
                        className={styles.checkbox}
                        checked={isSelected}
                        onChange={() => {
                          let newSelected = [...selectedRacers]
                          if (isSelected) {
                            newSelected = newSelected.filter((id) => id !== racer.id)
                          } else {
                            newSelected.push(racer.id)
                          }
                          handleFilterChange('racer', newSelected.join(','))
                        }}
                      />
                      {racer.name || 'Unknown'}
                    </label>
                  )
                })}
              </div>
            )}
          </div>
        </div>

        <div className={styles.filterGroup}>
          <Tooltip content="Show events starting on or after this date." multiline>
            <label htmlFor="from" className={styles.filterLabel}>
              From
            </label>
          </Tooltip>
          <input
            id="from"
            type="date"
            className={styles.filterInput}
            value={currentFilters.from || ''}
            onChange={(e) => handleFilterChange('from', e.target.value)}
          />
        </div>

        <div className={styles.filterGroup}>
          <Tooltip content="Show events starting on or before this date." multiline>
            <label htmlFor="to" className={styles.filterLabel}>
              To
            </label>
          </Tooltip>
          <input
            id="to"
            type="date"
            className={styles.filterInput}
            value={currentFilters.to || ''}
            onChange={(e) => handleFilterChange('to', e.target.value)}
          />
        </div>

        <div className={styles.filterGroup}>
          <Tooltip
            content="Sort events by date (grouped by week), registrations, name, or race duration."
            multiline
          >
            <label htmlFor="sort" className={styles.filterLabel}>
              Sort By
            </label>
          </Tooltip>
          <select
            id="sort"
            className={styles.filterSelect}
            value={currentSort}
            onChange={(e) =>
              handleFilterChange(
                'sort',
                e.target.value === DEFAULT_EVENT_SORT ? '' : e.target.value
              )
            }
          >
            {EVENT_SORT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>

        {activeFilterCount > 0 && (
          <button
            type="button"
            className={styles.clearButton}
            onClick={() => {
              setNameFilter('')
              router.push(pathname)
            }}
          >
            <X size={14} /> Clear Filters
          </button>
        )}
      </div>
    </div>
  )
}
