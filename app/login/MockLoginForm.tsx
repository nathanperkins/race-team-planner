import { signIn } from '@/lib/auth'
import { features } from '@/lib/config'
import prisma from '@/lib/prisma'
import styles from './login.module.css'
import MockLoginClient from './MockLoginClient'

export default async function MockLoginForm() {
  if (!features.mockAuth) {
    return null
  }

  const users = await prisma.user.findMany({
    select: {
      id: true,
      name: true,
      email: true,
    },
    orderBy: { name: 'asc' },
  })

  async function loginAction(formData: FormData) {
    'use server'
    if (!features.mockAuth) {
      return
    }
    const id = formData.get('id')
    if (typeof id === 'string' && id.trim().length > 0) {
      await signIn('credentials', { id, redirectTo: '/' })
    }
  }

  return (
    <div className={styles.devLogin}>
      <h3 className={styles.formHeader}>Dev Mode</h3>
      <MockLoginClient users={users} loginAction={loginAction} />
    </div>
  )
}
