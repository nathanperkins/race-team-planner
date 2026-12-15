'use client'

import { useState, useRef, useTransition } from 'react'
import { updateRegistrationCarClass } from '@/app/actions'
import { getCarClassDisplayName, getCarClassHoverTitle } from '@/lib/car-class-utils'
import { Car, ChevronDown } from 'lucide-react'
import styles from './EditableCarClass.module.css'
import LoadingOverlay from './LoadingOverlay'
import PortalDropdown from './PortalDropdown'
import Tooltip from './Tooltip'
import WarningDialog from './WarningDialog'

interface Props {
  registrationId?: string
  currentCarClassId: string
  currentCarClassShortName: string
  currentCarClassHoverTitle?: string | null
  placeholderLabel?: string
  carClasses?: { id: string; name: string; shortName: string; alias?: string | null }[]
  className?: string
  readOnly?: boolean
  showLabel?: boolean
  variant?: 'standard' | 'table' | 'pill' | 'icon' | 'full'
  pillStyle?: 'default' | 'group'
  deferSubmit?: boolean
  onChange?: (classId: string) => void
}

type State = {
  message: string
  errors?: Record<string, string[]>
  timestamp: number
}

const initialState: State = {
  message: '',
  timestamp: 0,
}

export default function EditableCarClass({
  registrationId,
  currentCarClassId,
  currentCarClassShortName,
  currentCarClassHoverTitle,
  placeholderLabel,
  carClasses,
  className,
  readOnly = false,
  showLabel = true,
  variant = 'standard',
  pillStyle = 'default',
  deferSubmit = false,
  onChange,
}: Props) {
  const [isOpen, setIsOpen] = useState(false)
  const [updateError, setUpdateError] = useState('')
  const [isPending, startTransition] = useTransition()
  const dropdownRef = useRef<HTMLDivElement>(null)

  const handleSelect = (classId: string, label: string) => {
    if (!registrationId || classId === currentCarClassId) return
    setIsOpen(false)
    if (deferSubmit) {
      onChange?.(classId)
      return
    }
    onChange?.(classId)
    const formData = new FormData()
    formData.append('registrationId', registrationId)
    formData.append('carClassId', classId)
    startTransition(async () => {
      try {
        const result = await updateRegistrationCarClass(initialState, formData)
        if (result.message && result.message !== 'Success') {
          const prefix = `Failed to update to ${label}: `
          setUpdateError(`${prefix}${result.message}`)
        }
      } catch (err) {
        const prefix = `Failed to update to ${label}: `
        setUpdateError(`${prefix}${err instanceof Error ? err.message : 'Unknown error'}`)
      }
    })
  }

  const matchedCurrentClass = carClasses?.find((cc) => cc.id === currentCarClassId)
  const hoverTitle =
    currentCarClassHoverTitle !== undefined
      ? (currentCarClassHoverTitle ?? undefined)
      : matchedCurrentClass
        ? getCarClassHoverTitle(matchedCurrentClass)
        : undefined
  const baseLabel = currentCarClassId ? currentCarClassShortName : (placeholderLabel ?? '-')
  const displayText = variant === 'full' ? 'Change' : showLabel ? `Class: ${baseLabel}` : baseLabel
  const isPlaceholder = !currentCarClassId
  const containerClassName = [
    styles.container,
    variant === 'table' ? styles.tableVariant : '',
    variant === 'pill' ? styles.pillVariant : '',
    variant === 'icon' ? styles.iconVariant : '',
    variant === 'full' ? styles.fullVariant : '',
    variant === 'pill' && pillStyle === 'group' ? styles.groupPill : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ')

  const hasAlternativeClass = Boolean(
    carClasses && carClasses.some((cc) => cc.id !== currentCarClassId)
  )

  if (readOnly || !registrationId || !carClasses || !hasAlternativeClass) {
    if (variant === 'full' && !hasAlternativeClass) {
      return null
    }
    return (
      <div className={containerClassName}>
        <Tooltip content={hoverTitle ?? ''} disabled={!hoverTitle || variant === 'full'}>
          <p
            className={styles.displayOnly}
            tabIndex={hoverTitle && variant !== 'full' ? 0 : undefined}
          >
            {(variant === 'pill' || variant === 'icon' || variant === 'full') && <Car size={12} />}
            {variant !== 'icon' && <span className={styles.pillText}>{displayText}</span>}
          </p>
        </Tooltip>
      </div>
    )
  }

  const dropdownMinWidth =
    variant === 'full' ? undefined : variant === 'pill' ? 160 : variant === 'icon' ? 220 : 250

  return (
    <>
      {isPending && <LoadingOverlay message="Updating car class..." />}
      <div className={containerClassName} ref={dropdownRef}>
        <Tooltip content={hoverTitle ?? ''} disabled={!hoverTitle || variant === 'full' || isOpen}>
          <button
            type="button"
            className={`${styles.editButton} ${isOpen ? styles.active : ''} ${
              isPlaceholder ? styles.placeholder : ''
            }`}
            onClick={() => setIsOpen((prev) => !prev)}
            disabled={isPending}
            title={hoverTitle && variant !== 'full' ? undefined : displayText}
            data-placeholder={isPlaceholder ? baseLabel : ''}
          >
            {(variant === 'pill' || variant === 'icon' || variant === 'full') && <Car size={12} />}
            {variant !== 'icon' && <span className={styles.pillText}>{displayText}</span>}
            {variant !== 'icon' && <ChevronDown size={12} className={styles.chevron} />}
          </button>
        </Tooltip>

        <PortalDropdown
          isOpen={isOpen}
          anchorRef={dropdownRef}
          onClose={() => setIsOpen(false)}
          className={styles.dropdown}
          upClassName={styles.dropdownUp}
          matchWidth={variant === 'full'}
          minWidth={dropdownMinWidth}
          offset={6}
          flipThreshold={160}
          desiredMaxHeight={300}
        >
          {carClasses.map((cc) => {
            const isCurrent = cc.id === currentCarClassId
            const resolvedLabel = getCarClassDisplayName(cc)
            const label =
              cc.name.toLowerCase() === resolvedLabel.toLowerCase()
                ? resolvedLabel
                : `${cc.name} (${resolvedLabel})`
            return (
              <button
                key={cc.id}
                type="button"
                className={`${styles.dropdownItem} ${isCurrent ? styles.active : ''}`}
                onClick={() => handleSelect(cc.id, resolvedLabel)}
                disabled={isPending || isCurrent}
                aria-current={isCurrent ? 'true' : undefined}
              >
                {label}
              </button>
            )
          })}
        </PortalDropdown>
      </div>
      <WarningDialog
        isOpen={updateError.length > 0}
        title="Update Failed"
        message={updateError}
        onConfirm={() => setUpdateError('')}
        hideCancel
        confirmLabel="OK"
      />
    </>
  )
}
