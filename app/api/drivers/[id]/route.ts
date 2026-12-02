import { NextResponse } from 'next/server'
import { verifyAdminSession } from '@/lib/auth-guards'
import prisma from '@/lib/prisma'
import { createLogger } from '@/lib/logger'

const logger = createLogger('api-drivers-id')
const DRIVER_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const guard = await verifyAdminSession()
    if (!guard.authorized) {
      return NextResponse.json({ error: guard.error }, { status: guard.status })
    }

    const { id } = await context.params
    if (!id || !DRIVER_ID_PATTERN.test(id)) {
      return NextResponse.json({ error: 'Invalid driver id' }, { status: 400 })
    }

    const user = await prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        image: true,
        racerStats: {
          select: {
            category: true,
            categoryId: true,
            irating: true,
            safetyRating: true,
            groupName: true,
          },
        },
      },
    })

    if (user) {
      return NextResponse.json({
        id: user.id,
        type: 'user' as const,
        name: user.name,
        image:
          user.image ||
          `https://api.dicebear.com/9.x/avataaars/png?seed=${encodeURIComponent(user.name ?? '')}`,
        racerStats: user.racerStats,
      })
    }

    const manualDriver = await prisma.manualDriver.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        image: true,
        irating: true,
      },
    })

    if (manualDriver) {
      return NextResponse.json({
        id: manualDriver.id,
        type: 'manual' as const,
        name: manualDriver.name,
        image: manualDriver.image,
        irating: manualDriver.irating,
      })
    }

    return NextResponse.json({ error: 'Driver not found' }, { status: 404 })
  } catch (error) {
    logger.error({ err: error }, 'Failed to fetch driver details')
    return NextResponse.json({ error: 'Failed to fetch driver details' }, { status: 500 })
  }
}
