import { notFound, permanentRedirect } from 'next/navigation'
import { buildLegacyDriverHubRedirectUrl } from '@/lib/driver-hub-utils'
import { isValidRouteId } from '@/lib/validation'

interface Props {
  params: Promise<{ userId: string }>
  searchParams?: Promise<Record<string, string | string[] | undefined>>
}

export default async function UserRegistrationsPage({ params, searchParams }: Props) {
  const { userId } = await params
  if (!isValidRouteId(userId)) {
    notFound()
  }

  const resolvedSearchParams = (await searchParams) || {}
  const redirectUrl = buildLegacyDriverHubRedirectUrl(userId, resolvedSearchParams)
  if (!redirectUrl) {
    notFound()
  }

  permanentRedirect(redirectUrl)
}
