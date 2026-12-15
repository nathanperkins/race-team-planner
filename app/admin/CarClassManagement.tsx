'use client'

import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Layers, Loader2, Search, X } from 'lucide-react'
import { MAX_CAR_CLASS_ALIAS_LENGTH, getCarClassDisplayName } from '@/lib/car-class-utils'
import { createLogger } from '@/lib/logger'
import {
  getAdminCarClasses,
  updateCarClassAlias,
  type AdminCarClassItem,
} from './car-classes/actions'
import styles from './CarClassManagement.module.css'

const logger = createLogger('car-class-management')

function formatUsageTooltip(cc: AdminCarClassItem): string {
  const parts: string[] = []
  if (cc.eventCount > 0) parts.push(`${cc.eventCount} event${cc.eventCount === 1 ? '' : 's'}`)
  if (cc.registrationCount > 0) {
    parts.push(`${cc.registrationCount} registration${cc.registrationCount === 1 ? '' : 's'}`)
  }
  if (cc.raceTeamCount > 0) {
    parts.push(`${cc.raceTeamCount} team slot${cc.raceTeamCount === 1 ? '' : 's'}`)
  }
  if (cc.raceResultCount > 0) {
    parts.push(`${cc.raceResultCount} race result${cc.raceResultCount === 1 ? '' : 's'}`)
  }
  return parts.length > 0 ? parts.join(' · ') : 'Not currently referenced by any event or result'
}

export default function CarClassManagement() {
  const [carClasses, setCarClasses] = useState<AdminCarClassItem[]>([])
  const [draftAliases, setDraftAliases] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [showAll, setShowAll] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [savingIds, setSavingIds] = useState<Set<string>>(() => new Set())
  const [error, setError] = useState<string | null>(null)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const fetchRequestIdRef = useRef(0)

  useEffect(() => {
    let cancelled = false
    const requestId = ++fetchRequestIdRef.current

    async function loadCarClasses() {
      try {
        const data = await getAdminCarClasses({ includeUnused: showAll })
        if (cancelled || requestId !== fetchRequestIdRef.current) return
        setCarClasses(data)
        setDraftAliases((prev) => {
          const next: Record<string, string> = {}
          for (const cc of data) {
            next[cc.id] = prev[cc.id] !== undefined ? prev[cc.id] : (cc.alias ?? '')
          }
          return next
        })
      } catch (err) {
        if (cancelled || requestId !== fetchRequestIdRef.current) return
        setError(err instanceof Error ? err.message : 'Failed to load car classes')
        logger.error({ err }, 'Failed to load car classes')
      } finally {
        if (!cancelled && requestId === fetchRequestIdRef.current) {
          setLoading(false)
        }
      }
    }

    void loadCarClasses()

    return () => {
      cancelled = true
    }
  }, [showAll])

  function handleToggleShowAll(nextShowAll: boolean) {
    setLoading(true)
    setError(null)
    setShowAll(nextShowAll)
  }

  // Track groups of classes resolving to the same display label so admins can immediately see combining
  const combinedGroupByKey = useMemo(() => {
    const groups = new Map<string, { count: number; names: string[] }>()
    for (const cc of carClasses) {
      const display = getCarClassDisplayName(cc)
      if (!display) continue
      const key = display.toLowerCase()
      const existing = groups.get(key) ?? { count: 0, names: [] }
      existing.count += 1
      existing.names.push(cc.name)
      groups.set(key, existing)
    }
    return groups
  }, [carClasses])

  const filteredClasses = useMemo(() => {
    const needle = searchQuery.trim().toLowerCase()
    if (!needle) return carClasses
    return carClasses.filter((cc) => {
      return (
        cc.name.toLowerCase().includes(needle) ||
        cc.shortName.toLowerCase().includes(needle) ||
        (cc.alias?.toLowerCase().includes(needle) ?? false) ||
        String(cc.externalId).includes(needle)
      )
    })
  }, [carClasses, searchQuery])

  const aliasedCount = useMemo(
    () => carClasses.filter((cc) => Boolean(cc.alias?.trim())).length,
    [carClasses]
  )

  async function handleSaveAlias(cc: AdminCarClassItem, nextValue: string | null) {
    setError(null)
    setStatusMessage(null)
    setSavingIds((prev) => {
      const next = new Set(prev)
      next.add(cc.id)
      return next
    })
    try {
      const updated = await updateCarClassAlias(cc.id, nextValue)
      setCarClasses((prev) =>
        prev.map((row) => (row.id === cc.id ? { ...row, alias: updated.alias } : row))
      )
      setDraftAliases((prev) => ({ ...prev, [cc.id]: updated.alias ?? '' }))
      setStatusMessage(
        updated.alias
          ? `Saved alias "${updated.alias}" for ${cc.name}.`
          : `Cleared alias for ${cc.name}.`
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update car class alias')
    } finally {
      setSavingIds((prev) => {
        if (!prev.has(cc.id)) return prev
        const next = new Set(prev)
        next.delete(cc.id)
        return next
      })
    }
  }

  return (
    <div className={styles.wrapper}>
      <div className={styles.toolbar}>
        <div className={styles.searchWrap}>
          <Search size={15} className={styles.searchIcon} aria-hidden="true" />
          <input
            type="text"
            aria-label="Search car classes"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by class name, short name, alias, or iRacing ID..."
            className={styles.searchInput}
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className={styles.searchClearBtn}
              aria-label="Clear car class search"
            >
              <X size={14} aria-hidden="true" />
            </button>
          )}
        </div>

        <div className={styles.toolbarRight}>
          <label className={styles.toggleLabel}>
            <input
              type="checkbox"
              className={styles.toggleCheckbox}
              checked={showAll}
              onChange={(e) => handleToggleShowAll(e.target.checked)}
            />
            <span>Show all classes</span>
          </label>
          {!loading && (
            <span className={styles.countSummary}>
              Showing {filteredClasses.length} of {carClasses.length}
              {aliasedCount > 0 ? ` · ${aliasedCount} aliased` : ''}
            </span>
          )}
        </div>
      </div>

      {error && (
        <div className={styles.error} role="alert">
          {error}
        </div>
      )}

      {statusMessage && (
        <div className={styles.status} role="status">
          <span>{statusMessage}</span>
          <button
            type="button"
            className={styles.statusDismiss}
            onClick={() => setStatusMessage(null)}
            aria-label="Dismiss status message"
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      )}

      <div className={styles.listContainer}>
        {loading ? (
          <div className={styles.loading}>
            <Loader2 className={styles.spin} size={22} aria-hidden="true" />
            <span>Loading car classes...</span>
          </div>
        ) : filteredClasses.length === 0 ? (
          <div className={styles.empty}>
            {carClasses.length === 0 && !showAll
              ? 'No car classes are currently in use. Enable "Show all classes" to view all synced iRacing classes.'
              : 'No car classes match your search.'}
          </div>
        ) : (
          <div className={styles.grid}>
            {filteredClasses.map((cc) => {
              const draft = draftAliases[cc.id] ?? cc.alias ?? ''
              const normalizedDraft = draft.trim()
              const normalizedSaved = (cc.alias ?? '').trim()
              const isDirty = normalizedDraft !== normalizedSaved
              const isSaving = savingIds.has(cc.id)
              const displayLabel = getCarClassDisplayName(cc)
              const group = combinedGroupByKey.get(displayLabel.toLowerCase())
              const isCombined = Boolean(group && group.count > 1)

              return (
                <div key={cc.id} className={styles.row}>
                  <div className={styles.classInfo}>
                    <div className={styles.classHeader}>
                      <span
                        className={styles.classDisplayName}
                        title={cc.alias ? cc.name : undefined}
                      >
                        {displayLabel}
                      </span>
                      <span
                        className={cc.usageCount > 0 ? styles.usagePill : styles.unusedPill}
                        title={formatUsageTooltip(cc)}
                      >
                        {cc.usageCount > 0
                          ? `${cc.usageCount} use${cc.usageCount === 1 ? '' : 's'}`
                          : 'Unused'}
                      </span>
                      {isCombined && group && (
                        <span
                          className={styles.combinedPill}
                          title={`Combined classes: ${group.names.join(' — ')}`}
                        >
                          <Layers size={12} aria-hidden="true" />
                          Combined ({group.count} classes)
                        </span>
                      )}
                    </div>
                    <div className={styles.classMeta}>
                      <span>Original: {cc.name}</span>
                      {cc.shortName && cc.shortName !== cc.name && (
                        <>
                          <span className={styles.metaDot} aria-hidden="true">
                            ·
                          </span>
                          <span>Short: {cc.shortName}</span>
                        </>
                      )}
                      <span className={styles.metaDot} aria-hidden="true">
                        ·
                      </span>
                      <span>
                        {cc.externalId >= 0 ? `iRacing ID: ${cc.externalId}` : 'Manual class'}
                      </span>
                    </div>
                  </div>

                  <div className={styles.aliasEditor}>
                    <input
                      type="text"
                      aria-label={`Alias for ${cc.name}`}
                      value={draft}
                      maxLength={MAX_CAR_CLASS_ALIAS_LENGTH}
                      onChange={(e) =>
                        setDraftAliases((prev) => ({ ...prev, [cc.id]: e.target.value }))
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && isDirty && !isSaving) {
                          e.preventDefault()
                          void handleSaveAlias(cc, draft)
                        } else if (e.key === 'Escape') {
                          setDraftAliases((prev) => ({ ...prev, [cc.id]: cc.alias ?? '' }))
                        }
                      }}
                      placeholder="Alias (e.g., GT3)"
                      className={styles.aliasInput}
                      disabled={isSaving}
                    />
                    <button
                      type="button"
                      onClick={() => void handleSaveAlias(cc, draft)}
                      disabled={!isDirty || isSaving}
                      className={styles.saveBtn}
                      title="Save alias"
                    >
                      {isSaving ? (
                        <Loader2 className={styles.spin} size={14} aria-hidden="true" />
                      ) : (
                        <Check size={14} aria-hidden="true" />
                      )}
                      Save
                    </button>
                    {cc.alias && (
                      <button
                        type="button"
                        onClick={() => void handleSaveAlias(cc, null)}
                        disabled={isSaving}
                        className={styles.clearBtn}
                        title="Clear alias"
                      >
                        <X size={14} aria-hidden="true" />
                        Clear
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
