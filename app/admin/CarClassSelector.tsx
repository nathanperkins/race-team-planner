'use client'

import { Plus, X } from 'lucide-react'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  type CustomEventData,
  MAX_CUSTOM_EVENT_CAR_CLASSES,
  type SyncedCarClassOption,
} from './customEventSchema'
import styles from './CarClassSelector.module.css'

interface SelectedSyncedClass {
  id: string
  name: string
  shortName: string
}

export interface CarClassSelectorProps {
  availableCarClasses?: SyncedCarClassOption[]
  initialCarClasses?: CustomEventData['carClasses']
  isDropdownOpen?: boolean
  onDropdownOpenChange?: (open: boolean) => void
  inputId?: string
}

function initializeSelections(
  initialCarClasses: CustomEventData['carClasses'],
  availableCarClasses: SyncedCarClassOption[]
): { synced: SelectedSyncedClass[]; custom: string[] } {
  const synced: SelectedSyncedClass[] = []
  const custom: string[] = []
  const seenSyncedIds = new Set<string>()
  const seenCustomNames = new Set<string>()
  const availableById = new Map(availableCarClasses.map((cc) => [cc.id, cc]))

  for (const cc of initialCarClasses ?? []) {
    const isSynced = Boolean(
      cc.id && (cc.externalId !== undefined ? cc.externalId >= 0 : availableById.has(cc.id))
    )

    if (isSynced && cc.id) {
      if (seenSyncedIds.has(cc.id)) continue
      seenSyncedIds.add(cc.id)
      const matched = availableById.get(cc.id)
      const shortName = cc.shortName || matched?.shortName || ''
      const name = cc.name || matched?.name || shortName
      synced.push({ id: cc.id, name, shortName })
    } else {
      const trimmed = cc.shortName.trim()
      if (!trimmed) continue
      const lower = trimmed.toLowerCase()
      if (seenCustomNames.has(lower)) continue
      seenCustomNames.add(lower)
      custom.push(trimmed)
    }
  }

  return { synced, custom }
}

function matchesSyncedOptionName(
  customName: string,
  option: Pick<SyncedCarClassOption, 'shortName' | 'name'>
): boolean {
  const lower = customName.trim().toLowerCase()
  if (!lower) return false
  return (
    option.shortName.trim().toLowerCase() === lower || option.name.trim().toLowerCase() === lower
  )
}

export default function CarClassSelector({
  availableCarClasses = [],
  initialCarClasses,
  isDropdownOpen,
  onDropdownOpenChange,
  inputId = 'carClasses',
}: CarClassSelectorProps) {
  const [selection, setSelection] = useState(() =>
    initializeSelections(initialCarClasses, availableCarClasses)
  )
  const { synced: selectedSynced, custom: customNames } = selection
  const [query, setQuery] = useState('')
  const [internalOpen, setInternalOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)

  const containerRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const listboxId = useId()
  const hintId = useId()

  const isControlled = isDropdownOpen !== undefined
  const isOpen = isControlled ? isDropdownOpen : internalOpen

  const setOpen = useCallback(
    (next: boolean) => {
      if (!isControlled) {
        setInternalOpen(next)
      }
      if (!next || (!isOpen && next)) {
        setActiveIndex(-1)
      }
      onDropdownOpenChange?.(next)
    },
    [isControlled, isOpen, onDropdownOpenChange]
  )

  useEffect(() => {
    if (!isOpen) return

    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }

    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [isOpen, setOpen])

  const selectedSyncedIds = useMemo(
    () => new Set(selectedSynced.map((cc) => cc.id)),
    [selectedSynced]
  )

  const sortedSyncedIds = useMemo(
    () => selectedSynced.map((cc) => cc.id).sort((a, b) => a.localeCompare(b)),
    [selectedSynced]
  )

  const totalSelected = selectedSynced.length + customNames.length
  const atMaxLimit = totalSelected >= MAX_CUSTOM_EVENT_CAR_CLASSES

  const optionReplacesCustom = useCallback(
    (option: Pick<SyncedCarClassOption, 'shortName' | 'name'>) =>
      customNames.some((name) => matchesSyncedOptionName(name, option)),
    [customNames]
  )

  const filteredOptions = useMemo(() => {
    const trimmed = query.trim().toLowerCase()
    return availableCarClasses.filter((cc) => {
      if (selectedSyncedIds.has(cc.id)) return false
      if (atMaxLimit && !optionReplacesCustom(cc)) return false
      if (!trimmed) return true
      return cc.shortName.toLowerCase().includes(trimmed) || cc.name.toLowerCase().includes(trimmed)
    })
  }, [atMaxLimit, availableCarClasses, optionReplacesCustom, query, selectedSyncedIds])

  const isNameAlreadySelected = useCallback(
    (candidate: string) => {
      const lower = candidate.trim().toLowerCase()
      if (!lower) return true
      return (
        selectedSynced.some((cc) => matchesSyncedOptionName(candidate, cc)) ||
        customNames.some((name) => name.trim().toLowerCase() === lower)
      )
    },
    [customNames, selectedSynced]
  )

  const findExactSyncedMatch = useCallback(
    (candidate: string): SyncedCarClassOption | undefined => {
      const lower = candidate.trim().toLowerCase()
      if (!lower) return undefined
      return availableCarClasses.find(
        (cc) => !selectedSyncedIds.has(cc.id) && matchesSyncedOptionName(candidate, cc)
      )
    },
    [availableCarClasses, selectedSyncedIds]
  )

  const { pendingSyncedMatches, pendingCustomTokens } = useMemo(() => {
    const seenSyncedIds = new Set<string>()
    const seenCustom = new Set<string>()
    const syncedMatches: SyncedCarClassOption[] = []
    const customTokens: string[] = []

    for (const part of query.split(',')) {
      const trimmed = part.trim()
      if (!trimmed) continue

      const syncedMatch = findExactSyncedMatch(trimmed)
      if (syncedMatch) {
        if (!seenSyncedIds.has(syncedMatch.id)) {
          seenSyncedIds.add(syncedMatch.id)
          syncedMatches.push(syncedMatch)
        }
        continue
      }

      const lower = trimmed.toLowerCase()
      if (seenCustom.has(lower) || isNameAlreadySelected(trimmed)) continue
      seenCustom.add(lower)
      customTokens.push(trimmed)
    }

    return { pendingSyncedMatches: syncedMatches, pendingCustomTokens: customTokens }
  }, [findExactSyncedMatch, isNameAlreadySelected, query])

  const committableSyncedMatches = useMemo(
    () => (atMaxLimit ? pendingSyncedMatches.filter(optionReplacesCustom) : pendingSyncedMatches),
    [atMaxLimit, optionReplacesCustom, pendingSyncedMatches]
  )
  const committableCustomTokens = useMemo(
    () => (atMaxLimit ? [] : pendingCustomTokens),
    [atMaxLimit, pendingCustomTokens]
  )

  const showCommitOption =
    committableCustomTokens.length > 0 ||
    (committableSyncedMatches.length > 0 && filteredOptions.length === 0)

  const syncedMatchLabel = committableSyncedMatches.map((cc) => cc.shortName).join(', ')
  const customOptionLabel = committableCustomTokens.join(', ')
  const commitOptionLabel =
    committableSyncedMatches.length > 0 && committableCustomTokens.length > 0
      ? `Select ${syncedMatchLabel} and add "${customOptionLabel}" as custom class`
      : committableCustomTokens.length > 0
        ? `Add "${customOptionLabel}" as custom class`
        : `Select ${syncedMatchLabel}`

  const optionCount = filteredOptions.length + (showCommitOption ? 1 : 0)
  const clampedActiveIndex =
    isOpen && activeIndex >= 0 && optionCount > 0 ? Math.min(activeIndex, optionCount - 1) : -1

  const handleSelectSynced = useCallback(
    (option: SyncedCarClassOption) => {
      if (selectedSyncedIds.has(option.id)) return
      const replacesCustom = optionReplacesCustom(option)
      if (atMaxLimit && !replacesCustom) return
      setSelection((prev) => ({
        synced: [...prev.synced, { id: option.id, name: option.name, shortName: option.shortName }],
        custom: prev.custom.filter((name) => !matchesSyncedOptionName(name, option)),
      }))
      setQuery('')
      setActiveIndex(-1)
      inputRef.current?.focus()
    },
    [atMaxLimit, optionReplacesCustom, selectedSyncedIds]
  )

  const handleCommitQuery = useCallback(() => {
    if (committableSyncedMatches.length === 0 && committableCustomTokens.length === 0) return

    setSelection((prev) => {
      const nextSynced = [...prev.synced]
      let nextCustom = [...prev.custom]

      for (const match of committableSyncedMatches) {
        if (nextSynced.some((cc) => cc.id === match.id)) continue
        const replacesCustom = nextCustom.some((name) => matchesSyncedOptionName(name, match))
        if (
          nextSynced.length + nextCustom.length >= MAX_CUSTOM_EVENT_CAR_CLASSES &&
          !replacesCustom
        ) {
          continue
        }
        nextSynced.push({ id: match.id, name: match.name, shortName: match.shortName })
        nextCustom = nextCustom.filter((name) => !matchesSyncedOptionName(name, match))
      }

      const remainingSlots = MAX_CUSTOM_EVENT_CAR_CLASSES - (nextSynced.length + nextCustom.length)
      if (remainingSlots > 0 && committableCustomTokens.length > 0) {
        const existingCustomLower = new Set(nextCustom.map((n) => n.trim().toLowerCase()))
        const filteredCustom = committableCustomTokens.filter((token) => {
          const lower = token.toLowerCase()
          return (
            !nextSynced.some((cc) => matchesSyncedOptionName(token, cc)) &&
            !existingCustomLower.has(lower)
          )
        })
        nextCustom = [...nextCustom, ...filteredCustom.slice(0, remainingSlots)]
      }

      return { synced: nextSynced, custom: nextCustom }
    })

    setQuery('')
    setActiveIndex(-1)
    inputRef.current?.focus()
  }, [committableCustomTokens, committableSyncedMatches])

  const handleRemoveSynced = (id: string) => {
    setSelection((prev) => ({
      ...prev,
      synced: prev.synced.filter((cc) => cc.id !== id),
    }))
  }

  const handleRemoveCustom = (nameToRemove: string) => {
    setSelection((prev) => ({
      ...prev,
      custom: prev.custom.filter((name) => name !== nameToRemove),
    }))
  }

  const handleInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (!isOpen) {
        setOpen(true)
        setActiveIndex(optionCount > 0 ? 0 : -1)
        return
      }
      if (optionCount > 0) {
        setActiveIndex((prev) => (prev < optionCount - 1 ? prev + 1 : 0))
      }
      return
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault()
      if (!isOpen) {
        setOpen(true)
        setActiveIndex(optionCount > 0 ? optionCount - 1 : -1)
        return
      }
      if (optionCount > 0) {
        setActiveIndex((prev) => (prev > 0 ? prev - 1 : optionCount - 1))
      }
      return
    }

    if (event.key === 'Enter') {
      if (isOpen || query.trim().length > 0) {
        event.preventDefault()
      }
      if (clampedActiveIndex >= 0 && clampedActiveIndex < filteredOptions.length) {
        handleSelectSynced(filteredOptions[clampedActiveIndex])
      } else if (clampedActiveIndex === filteredOptions.length && showCommitOption) {
        handleCommitQuery()
      } else if (committableSyncedMatches.length > 0 || showCommitOption) {
        handleCommitQuery()
      }
      return
    }

    if (event.key === 'Escape' && isOpen) {
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
      return
    }

    if (event.key === 'Backspace' && query === '') {
      setSelection((prev) => {
        if (prev.custom.length > 0) {
          return { ...prev, custom: prev.custom.slice(0, -1) }
        }
        if (prev.synced.length > 0) {
          return { ...prev, synced: prev.synced.slice(0, -1) }
        }
        return prev
      })
    }
  }

  const activeOptionId =
    clampedActiveIndex >= 0
      ? clampedActiveIndex < filteredOptions.length
        ? `${listboxId}-opt-${filteredOptions[clampedActiveIndex].id}`
        : `${listboxId}-opt-custom`
      : undefined

  return (
    <div className={styles.container} ref={containerRef}>
      {/* Hidden inputs for FormData submission and useUnsavedCustomEventGuard */}
      {sortedSyncedIds.map((id) => (
        <input key={id} type="hidden" name="carClassIds" value={id} />
      ))}
      <input type="hidden" name="carClasses" value={customNames.join(', ')} />

      <div className={styles.dropdownAnchor}>
        <div
          className={styles.control}
          onClick={() => {
            inputRef.current?.focus()
            setOpen(true)
          }}
        >
          {selectedSynced.map((cc) => (
            <span
              key={cc.id}
              className={`${styles.chip} ${styles.syncedChip}`}
              title={cc.name && cc.name !== cc.shortName ? cc.name : undefined}
            >
              <span className={styles.chipLabel}>{cc.shortName}</span>
              <button
                type="button"
                className={styles.removeChipButton}
                aria-label={`Remove ${cc.shortName}`}
                onClick={(e) => {
                  e.stopPropagation()
                  handleRemoveSynced(cc.id)
                }}
              >
                <X size={14} />
              </button>
            </span>
          ))}

          {customNames.map((name) => (
            <span key={name} className={`${styles.chip} ${styles.customChip}`}>
              <span className={styles.chipLabel}>{name}</span>
              <span className={styles.customBadge}>Custom</span>
              <button
                type="button"
                className={styles.removeChipButton}
                aria-label={`Remove ${name}`}
                onClick={(e) => {
                  e.stopPropagation()
                  handleRemoveCustom(name)
                }}
              >
                <X size={14} />
              </button>
            </span>
          ))}

          {/* Search input intentionally omits `name` so filter typing does not dirty FormData */}
          <input
            ref={inputRef}
            id={inputId}
            type="text"
            role="combobox"
            aria-expanded={isOpen}
            aria-autocomplete="list"
            aria-controls={isOpen ? listboxId : undefined}
            aria-activedescendant={activeOptionId}
            aria-describedby={hintId}
            aria-required="true"
            autoComplete="off"
            required={totalSelected === 0}
            className={styles.searchInput}
            placeholder={
              totalSelected === 0
                ? 'Search iRacing classes or type a custom class...'
                : 'Add another class...'
            }
            value={query}
            onFocus={() => setOpen(true)}
            onChange={(e) => {
              setQuery(e.target.value)
              setActiveIndex(-1)
              if (!isOpen) setOpen(true)
            }}
            onKeyDown={handleInputKeyDown}
          />
        </div>

        {isOpen && (
          <ul
            id={listboxId}
            role="listbox"
            aria-label="Car classes"
            className={styles.dropdown}
            onMouseDown={(e) => e.preventDefault()}
          >
            {atMaxLimit && (
              <li className={styles.limitBanner} role="presentation">
                Maximum of {MAX_CUSTOM_EVENT_CAR_CLASSES} car classes selected.
              </li>
            )}

            {filteredOptions.map((option, index) => {
              const isActive = clampedActiveIndex === index
              return (
                <li
                  key={option.id}
                  id={`${listboxId}-opt-${option.id}`}
                  role="option"
                  aria-selected={isActive}
                  className={`${styles.option} ${isActive ? styles.optionActive : ''}`}
                  onClick={() => handleSelectSynced(option)}
                >
                  <span className={styles.optionShortName}>{option.shortName}</span>
                  {option.name && option.name !== option.shortName && (
                    <span className={styles.optionFullName}>{option.name}</span>
                  )}
                </li>
              )
            })}

            {!atMaxLimit && filteredOptions.length === 0 && !showCommitOption && (
              <li className={styles.emptyState} role="presentation">
                {availableCarClasses.length === 0
                  ? 'No synced car classes available. Type a class name and press Enter to add a custom class.'
                  : query.trim()
                    ? 'No matching synced classes.'
                    : 'All synced car classes are selected.'}
              </li>
            )}

            {showCommitOption && (
              <li
                id={`${listboxId}-opt-custom`}
                role="option"
                aria-selected={clampedActiveIndex === filteredOptions.length}
                className={`${styles.customOption} ${
                  clampedActiveIndex === filteredOptions.length ? styles.customOptionActive : ''
                }`}
                onClick={handleCommitQuery}
              >
                <Plus size={15} />
                <span>{commitOptionLabel}</span>
              </li>
            )}
          </ul>
        )}
      </div>

      <p id={hintId} className={styles.hint}>
        Select synced iRacing classes when available so merging into an official event later matches
        automatically.
      </p>
    </div>
  )
}
