import { auth } from '@/lib/auth'
import { getClubName } from '@/lib/config'
import { loadDriverHubData } from '@/lib/driver-hub-data'
import { parseDriverHubSearchParams, type DriverHubRawSearchParams } from '@/lib/driver-hub-utils'
import { isValidRouteId } from '@/lib/validation'
import { headers } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import DriverHubClient from './DriverHubClient'

interface Props {
  params: Promise<{ id: string }>
  searchParams?: Promise<DriverHubRawSearchParams>
}

export default async function DriverHubPage({ params, searchParams }: Props) {
  const session = await auth()
  if (!session?.user?.id) {
    redirect('/login')
  }

  const { id } = await params
  if (!isValidRouteId(id)) {
    notFound()
  }

  const now = new Date()
  const discordGuildId = process.env.DISCORD_GUILD_ID
  const requestHeaders = await headers()
  const userAgent = requestHeaders.get('user-agent') ?? ''
  const data = await loadDriverHubData({
    targetUserId: id,
    viewerUserId: session.user.id,
    discordGuildId,
    userAgent,
    now,
  })

  if (!data) {
    notFound()
  }

  const resolvedSearchParams = (await searchParams) || {}
  const initialFilters = parseDriverHubSearchParams(resolvedSearchParams)
  const appBaseUrl = process.env.NEXTAUTH_URL || 'http://localhost:3000'

  return (
    <DriverHubClient
      data={data}
      initialFilters={initialFilters}
      appBaseUrl={appBaseUrl}
      discordGuildId={discordGuildId}
      clubName={getClubName()}
    />
  )
}
