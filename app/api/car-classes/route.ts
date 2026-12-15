import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { createLogger } from '@/lib/logger'

const logger = createLogger('api-car-classes')

export async function GET(request?: Request) {
  try {
    const session = await auth()

    if (!session?.user) {
      return Response.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const syncedOnly = request
      ? new URL(request.url).searchParams.get('syncedOnly') === 'true'
      : false

    const carClasses = await prisma.carClass.findMany({
      where: syncedOnly ? { externalId: { gte: 0 } } : undefined,
      select: {
        id: true,
        name: true,
        shortName: true,
        alias: true,
        externalId: true,
      },
      orderBy: [{ shortName: 'asc' }, { name: 'asc' }],
    })

    return Response.json(carClasses)
  } catch (error) {
    logger.error({ err: error }, 'Error fetching car classes')
    return Response.json({ error: 'Failed to fetch car classes' }, { status: 500 })
  }
}
