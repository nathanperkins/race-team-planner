'use client'

import { useEffect, useId, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Pencil, Pin, PinOff } from 'lucide-react'
import { useTimeZone } from '@/components/TimeZoneProvider'
import { MAX_PIN_NOTE_LENGTH, validatePinNote } from '@/lib/pinned-events'
import { formatRaceDateTime } from '@/lib/timezone-utils'
import { pinEventAction, unpinEventAction } from './pinEventActions'
import styles from './admin.module.css'

export interface AdminPinnedEventItem {
  id: string
  name: string
  track: string
  trackConfig: string | null
  startTime: string
  endTime: string
  pinnedAt: string
  pinNote: string | null
  lastDiscordAnnouncedAt?: string | null
  lastDiscordAnnouncedBy?: string | null
}

interface PinnedEventsOverviewProps {
  events: AdminPinnedEventItem[]
}

export default function PinnedEventsOverview({ events }: PinnedEventsOverviewProps) {
  const router = useRouter()
  const { timeZone } = useTimeZone()
  const counterIdPrefix = useId()
  const editTriggerRefs = useRef<Map<string, HTMLButtonElement>>(new Map())
  const pendingFocusEventIdRef = useRef<string | null>(null)
  const [prevEvents, setPrevEvents] = useState(events)
  const [items, setItems] = useState<AdminPinnedEventItem[]>(events)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [noteDraft, setNoteDraft] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  if (prevEvents !== events) {
    setPrevEvents(events)
    setItems(events)
  }

  useEffect(() => {
    if (editingId === null && pendingFocusEventIdRef.current) {
      const targetId = pendingFocusEventIdRef.current
      pendingFocusEventIdRef.current = null
      editTriggerRefs.current.get(targetId)?.focus()
    }
  }, [editingId])

  const startEditing = (event: AdminPinnedEventItem) => {
    setEditingId(event.id)
    setNoteDraft(event.pinNote ?? '')
    setError(null)
  }

  const cancelEditing = (restoreFocusForId?: string) => {
    if (busyId) return
    if (restoreFocusForId) {
      pendingFocusEventIdRef.current = restoreFocusForId
    }
    setEditingId(null)
    setNoteDraft('')
    setError(null)
  }

  const handleSaveNote = async (eventId: string) => {
    if (busyId) return

    const validation = validatePinNote(noteDraft)
    if (!validation.valid) {
      setError(validation.error)
      return
    }

    setBusyId(eventId)
    setError(null)

    try {
      const result = await pinEventAction(eventId, noteDraft)
      if (!result.success) {
        setError(result.error)
        return
      }

      setItems((prev) =>
        prev.map((item) =>
          item.id === eventId
            ? {
                ...item,
                pinnedAt: result.pinnedAt,
                pinNote: result.pinNote,
              }
            : item
        )
      )
      pendingFocusEventIdRef.current = eventId
      setEditingId(null)
      setNoteDraft('')
      router.refresh()
    } catch {
      setError('Failed to update pin note. Please try again.')
    } finally {
      setBusyId(null)
    }
  }

  const handleUnpin = async (eventId: string) => {
    if (busyId) return

    setBusyId(eventId)
    setError(null)

    try {
      const result = await unpinEventAction(eventId)
      if (!result.success) {
        setError(result.error)
        return
      }

      setItems((prev) => prev.filter((item) => item.id !== eventId))
      if (editingId === eventId) {
        setEditingId(null)
        setNoteDraft('')
      }
      router.refresh()
    } catch {
      setError('Failed to unpin event. Please try again.')
    } finally {
      setBusyId(null)
    }
  }

  const draftLength = Array.from(noteDraft).length
  const isOverLimit = draftLength > MAX_PIN_NOTE_LENGTH

  return (
    <section className={styles.manualEventsWrapper} aria-label="Pinned Events">
      <div className={styles.pinnedOverviewHeader}>
        <h3 className={styles.subSectionTitle}>
          <span className={styles.pinnedOverviewTitleRow}>
            <Pin size={15} className={styles.pinnedOverviewIcon} aria-hidden="true" />
            Pinned Events
          </span>
        </h3>
        {items.length > 0 && (
          <span className={styles.pinnedCountBadge}>
            {items.length} active {items.length === 1 ? 'pin' : 'pins'}
          </span>
        )}
      </div>

      {error && (
        <div role="alert" className={styles.pinnedErrorBanner}>
          {error}
        </div>
      )}

      {items.length === 0 ? (
        <p className={styles.emptyText}>
          No active pinned events. Pin any upcoming event from Event Details to feature it on Pit
          Wall and Events.
        </p>
      ) : (
        <div className={styles.manualEventsList}>
          {items.map((event) => {
            const isEditing = editingId === event.id
            const isRowBusy = busyId === event.id
            const counterId = `${counterIdPrefix}-${event.id}`

            return (
              <div key={event.id} className={styles.pinnedEventRow}>
                <div className={styles.manualEventInfo}>
                  <div className={styles.pinnedEventTitleLine}>
                    <Link
                      href={`/events?eventId=${encodeURIComponent(event.id)}`}
                      className={styles.pinnedEventLink}
                    >
                      {event.name}
                    </Link>
                  </div>

                  <div className={styles.manualEventMeta} suppressHydrationWarning>
                    <span>
                      {event.track}
                      {event.trackConfig ? ` (${event.trackConfig})` : ''}
                    </span>
                    <span>•</span>
                    <span>{formatRaceDateTime(event.startTime, timeZone)}</span>
                    {event.lastDiscordAnnouncedAt && (
                      <>
                        <span>•</span>
                        <span>
                          Announced {formatRaceDateTime(event.lastDiscordAnnouncedAt, timeZone)}
                          {event.lastDiscordAnnouncedBy
                            ? ` by ${event.lastDiscordAnnouncedBy}`
                            : ''}
                        </span>
                      </>
                    )}
                  </div>

                  {isEditing ? (
                    <form
                      className={styles.pinnedInlineForm}
                      onSubmit={(e) => {
                        e.preventDefault()
                        void handleSaveNote(event.id)
                      }}
                    >
                      <div className={styles.pinnedInlineInputRow}>
                        <input
                          type="text"
                          className={styles.pinnedNoteInput}
                          value={noteDraft}
                          onChange={(e) => {
                            setNoteDraft(e.target.value)
                            if (error) setError(null)
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape' && !e.nativeEvent.isComposing && !isRowBusy) {
                              e.preventDefault()
                              cancelEditing(event.id)
                            }
                          }}
                          aria-describedby={counterId}
                          aria-invalid={isOverLimit || Boolean(error)}
                          placeholder="Add an optional pin note (leave blank for no note)"
                          aria-label={`Pin note for ${event.name}`}
                          disabled={isRowBusy}
                          autoFocus
                        />
                        <span
                          id={counterId}
                          className={`${styles.pinnedNoteCounter} ${
                            isOverLimit ? styles.pinnedNoteCounterOver : ''
                          }`}
                        >
                          {draftLength} / {MAX_PIN_NOTE_LENGTH}
                        </span>
                      </div>
                      <div className={styles.pinnedInlineActions}>
                        <button type="submit" className={styles.pinnedSaveBtn} disabled={isRowBusy}>
                          {isRowBusy ? 'Saving...' : 'Save'}
                        </button>
                        <button
                          type="button"
                          className={styles.pinnedCancelBtn}
                          onClick={() => cancelEditing(event.id)}
                          disabled={isRowBusy}
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  ) : event.pinNote ? (
                    <p className={styles.pinnedEventNote}>{event.pinNote}</p>
                  ) : (
                    <p className={styles.pinnedEventNoteEmpty}>No note</p>
                  )}
                </div>

                {!isEditing && (
                  <div className={styles.manualEventActions}>
                    <button
                      ref={(el) => {
                        if (el) {
                          editTriggerRefs.current.set(event.id, el)
                        } else {
                          editTriggerRefs.current.delete(event.id)
                        }
                      }}
                      type="button"
                      className={styles.pinnedActionBtn}
                      onClick={() => startEditing(event)}
                      disabled={busyId !== null}
                    >
                      <Pencil size={13} aria-hidden="true" />
                      Edit Note
                    </button>
                    <button
                      type="button"
                      className={styles.pinnedUnpinBtn}
                      onClick={() => void handleUnpin(event.id)}
                      disabled={busyId !== null}
                    >
                      <PinOff size={13} aria-hidden="true" />
                      {isRowBusy ? 'Unpinning...' : 'Unpin'}
                    </button>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
