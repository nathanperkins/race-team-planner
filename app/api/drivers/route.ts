import { NextResponse } from 'next/server'
import { verifyAdminSession } from '@/lib/auth-guards'
import prisma from '@/lib/prisma'
import { createLogger } from '@/lib/logger'

const logger = createLogger('api-drivers')

export async function GET() {
  try {
    const guard = await verifyAdminSession()
    if (!guard.authorized) {
      return NextResponse.json({ error: guard.error }, { status: guard.status })
    }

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
        isManual: false,
      })),
      ...manualDrivers.map((d) => ({
        id: d.id,
        name: d.name,
        image: d.image,
        iracingCustomerId: null,
        isManual: true,
      })),
    ].sort((a, b) => (a.name || '').localeCompare(b.name || ''))

    return NextResponse.json(drivers)
  } catch (error) {
    logger.error({ err: error }, 'Failed to fetch drivers')
    return NextResponse.json({ error: 'Failed to fetch drivers' }, { status: 500 })
  }
}
