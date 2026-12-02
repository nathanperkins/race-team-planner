import { notFound, redirect } from 'next/navigation'
import { isValidRouteId } from '@/lib/validation'

interface Props {
  params: Promise<{ id: string }>
}

export default async function EventPage({ params }: Props) {
  const { id } = await params
  if (!isValidRouteId(id)) {
    notFound()
  }
  redirect(`/events?eventId=${encodeURIComponent(id)}`)
}
