'use client'

import { X, Trash2 } from 'lucide-react'
import { useActionState, useEffect, useRef, useState } from 'react'
import { updateCustomEvent, deleteCustomEvent } from './actions'
import styles from './AddEventModal.module.css'
import LoadingOverlay from '@/components/LoadingOverlay'
import WarningDialog from '@/components/WarningDialog'
import { useTimeZone } from '@/components/TimeZoneProvider'
import { convertDateTimeLocalTimeZone, formatDateTimeForInput } from '@/lib/timezone-utils'
import CustomEventFormFields from './CustomEventFormFields'
import type { CustomEventData, SyncedCarClassOption } from './customEventSchema'
import { useUnsavedCustomEventGuard } from './useUnsavedCustomEventGuard'

interface EditEventModalProps {
  onClose: () => void
  event: CustomEventData
  availableCarClasses?: SyncedCarClassOption[]
}

export default function EditEventModal({
  onClose,
  event,
  availableCarClasses = [],
}: EditEventModalProps) {
  const [state, formAction, pending] = useActionState(updateCustomEvent, { message: '' })
  const { timeZone: viewerTimeZone, localTimeZone } = useTimeZone()
  const [timeZone, setTimeZone] = useState<string>(viewerTimeZone)
  const [isDeleting, setIsDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false)
  const [carClassDropdownOpen, setCarClassDropdownOpen] = useState(false)
  const modalRef = useRef<HTMLDivElement>(null)
  const formRef = useRef<HTMLFormElement>(null)

  // Close on successful submission
  useEffect(() => {
    if (state.message === 'Success') {
      const timer = setTimeout(() => onClose(), 500)
      return () => clearTimeout(timer)
    }
  }, [state.message, onClose])

  const [timeslots, setTimeslots] = useState<Array<{ id: string; startTime: string }>>(() => {
    if (event.races && event.races.length > 0) {
      return event.races.map((r) => ({
        id: r.id,
        startTime: formatDateTimeForInput(r.startTime, viewerTimeZone),
      }))
    }
    return [{ id: '', startTime: formatDateTimeForInput(event.startTime || '', viewerTimeZone) }]
  })

  const { confirmDiscardOpen, requestClose, confirmDiscard, cancelDiscard } =
    useUnsavedCustomEventGuard({
      formRef,
      timeslots,
      timeZone,
      onClose,
      isBusy: pending || isDeleting,
      isSaved: state.message === 'Success',
      isOtherDialogOpen: confirmDeleteOpen || carClassDropdownOpen,
      onOtherDialogEscape: () => {
        if (confirmDeleteOpen) {
          setConfirmDeleteOpen(false)
        } else if (carClassDropdownOpen) {
          setCarClassDropdownOpen(false)
        }
      },
    })

  // Close on backdrop click
  const handleBackdropClick = (e: React.MouseEvent) => {
    if (e.target === modalRef.current) {
      requestClose()
    }
  }

  const handleTimeZoneChange = (nextTimeZone: string) => {
    setTimeslots((prev) =>
      prev.map((ts) => ({
        ...ts,
        startTime: convertDateTimeLocalTimeZone(ts.startTime, timeZone, nextTimeZone),
      }))
    )
    setTimeZone(nextTimeZone)
  }

  const handleDelete = async () => {
    setConfirmDeleteOpen(false)
    setIsDeleting(true)
    setDeleteError('')

    if (!event.id) {
      setDeleteError('Event ID is missing.')
      setIsDeleting(false)
      return
    }
    const result = await deleteCustomEvent(event.id)

    if (result.success) {
      onClose()
    } else {
      setDeleteError(result.message)
      setIsDeleting(false)
    }
  }

  return (
    <>
      {(pending || isDeleting) && (
        <LoadingOverlay message={isDeleting ? 'Deleting event...' : 'Updating event...'} />
      )}
      <div className={styles.backdrop} ref={modalRef} onClick={handleBackdropClick}>
        <div
          className={styles.modal}
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-custom-event-title"
        >
          <div className={styles.header}>
            <h2 id="edit-custom-event-title" className={styles.title}>
              Edit Custom Event
            </h2>
            <button
              className={styles.closeButton}
              onClick={requestClose}
              type="button"
              aria-label="Close modal"
              disabled={pending || isDeleting}
            >
              <X size={24} />
            </button>
          </div>

          <form action={formAction} className={styles.form} ref={formRef}>
            <input type="hidden" name="eventId" value={event.id} />

            <CustomEventFormFields
              event={event}
              timeslots={timeslots}
              setTimeslots={setTimeslots}
              timeZone={timeZone}
              onTimeZoneChange={handleTimeZoneChange}
              localTimeZone={localTimeZone}
              availableCarClasses={availableCarClasses}
              isCarClassDropdownOpen={carClassDropdownOpen}
              onCarClassDropdownOpenChange={setCarClassDropdownOpen}
            />

            {state.message && state.message !== 'Success' && (
              <div className={styles.error}>{state.message}</div>
            )}

            {deleteError && <div className={styles.error}>{deleteError}</div>}

            {state.message === 'Success' && (
              <div className={styles.success}>Event updated successfully!</div>
            )}

            <div className={styles.actions}>
              <button
                type="button"
                className={styles.deleteButton}
                onClick={() => setConfirmDeleteOpen(true)}
                disabled={isDeleting || pending}
              >
                <Trash2 size={16} />
                {isDeleting ? 'Deleting...' : 'Delete Event'}
              </button>
              <div style={{ flex: 1 }} />
              <button
                type="button"
                className={styles.cancelButton}
                onClick={requestClose}
                disabled={pending || isDeleting}
              >
                Cancel
              </button>
              <button
                type="submit"
                className={styles.submitButton}
                disabled={pending || isDeleting}
              >
                {pending ? 'Updating...' : 'Update Event'}
              </button>
            </div>
          </form>
        </div>
      </div>
      <WarningDialog
        isOpen={confirmDeleteOpen}
        title="Delete Event?"
        message="Are you sure you want to delete this event? This action cannot be undone."
        onConfirm={handleDelete}
        onCancel={() => setConfirmDeleteOpen(false)}
      />
      <WarningDialog
        isOpen={confirmDiscardOpen}
        title="Discard Unsaved Changes?"
        message="You have unsaved changes. Are you sure you want to close and discard them?"
        confirmLabel="Discard"
        cancelLabel="Keep Editing"
        confirmTone="destructive"
        onConfirm={confirmDiscard}
        onCancel={cancelDiscard}
      />
    </>
  )
}
