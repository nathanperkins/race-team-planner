import { NextResponse } from 'next/server'
import { checkDatabaseHealth } from '@/lib/health-check'

export async function GET() {
  const isHealthy = await checkDatabaseHealth()
  if (isHealthy) {
    return NextResponse.json({ status: 'ok', database: 'connected' })
  }
  return NextResponse.json({ status: 'error', database: 'disconnected' }, { status: 500 })
}
