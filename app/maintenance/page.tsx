import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import { appTitle } from '@/lib/config'
import { getMaintenanceState, getServerNowMs } from '@/lib/maintenance'
import { isMaintenanceBlockingUser } from '@/lib/maintenance-utils'
import MaintenanceScreen from './MaintenanceScreen'

export const dynamic = 'force-dynamic'

export default async function MaintenancePage() {
  const [session, maintenance] = await Promise.all([
    auth(),
    getMaintenanceState({ bypassCache: true }),
  ])

  if (
    !maintenance.enabled ||
    !isMaintenanceBlockingUser(maintenance, session?.user?.id, session?.user?.role)
  ) {
    redirect('/')
  }

  return (
    <MaintenanceScreen
      maintenance={{ ...maintenance, activatedByUserId: null }}
      appTitle={appTitle}
      signedInUserName={session?.user?.name ?? null}
      initialNowMs={getServerNowMs()}
    />
  )
}
