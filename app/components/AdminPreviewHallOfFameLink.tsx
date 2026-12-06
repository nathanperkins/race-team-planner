'use client'

import Link from 'next/link'
import { useAdminPreviewSettings } from '@/lib/admin-preview'

interface AdminPreviewHallOfFameLinkProps {
  isAdmin: boolean
  className?: string
}

/**
 * Renders the Hall of Fame back-link on Completed Registrations ONLY for admins
 * who have enabled the local Hall of Fame & Trophy Room preview toggle.
 */
export default function AdminPreviewHallOfFameLink({
  isAdmin,
  className,
}: AdminPreviewHallOfFameLinkProps) {
  const { settings } = useAdminPreviewSettings(isAdmin)

  if (!isAdmin || !settings.showHallOfFameAndTrophyRoom) {
    return null
  }

  return (
    <Link href="/hall-of-fame" className={className}>
      Hall of Fame
    </Link>
  )
}
