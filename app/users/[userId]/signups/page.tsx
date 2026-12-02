import { notFound, redirect } from 'next/navigation'
import { isValidRouteId } from '@/lib/validation'

export default async function Page({ params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params
  if (!isValidRouteId(userId)) {
    notFound()
  }
  redirect(`/users/${encodeURIComponent(userId)}/registrations`)
}
