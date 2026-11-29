import { NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { UserRole } from '@/lib/generated/prisma/enums'
import prisma from '@/lib/prisma'
import { createLogger } from '@/lib/logger'

const logger = createLogger('api-drivers')

export async function GET() {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if (session.user.role !== UserRole.ADMIN) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  try {
    const [users, manualDrivers] = await Promise.all([
      prisma.user.findMany({
        select: {
          id: true,
          name: true,
          image: true,
          iracingCustomerId: true,
        },
      }),
      prisma.manualDriver.findMany({
        select: {
          id: true,
          name: true,
          image: true,
        },
      }),
    ])

    const drivers = [
      ...users.map((u) => ({
        id: u.id,
        name: u.name,
        image:
          u.image ||
          `https://api.dicebear.com/9.x/avataaars/png?seed=${encodeURIComponent(u.name ?? '')}`,
        iracingCustomerId: u.iracingCustomerId,
      })),
      ...manualDrivers.map((d) => ({
        id: d.id,
        name: d.name,
        image: d.image,
        iracingCustomerId: null,
      })),
    ].sort((a, b) => (a.name || '').localeCompare(b.name || ''))

    return NextResponse.json(drivers)
  } catch (error) {
    logger.error({ err: error }, 'Failed to fetch drivers')
    return NextResponse.json({ error: 'Failed to fetch drivers' }, { status: 500 })
  }
}
