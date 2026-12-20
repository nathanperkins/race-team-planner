'use client'

import { useId } from 'react'
import {
  Award,
  BookOpen,
  Calendar,
  ExternalLink,
  FileText,
  Flag,
  House,
  LogOut,
  MessageSquare,
  RotateCcwClock,
  ShieldCheck,
  Trophy,
  UserPen,
  UserRound,
  Users,
  type LucideIcon,
} from 'lucide-react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import styles from './sidebar.module.css'
import { signOut, useSession } from 'next-auth/react'
import { type Session } from 'next-auth'
import Image from 'next/image'
import { getOnboardingStatus, OnboardingStatus } from '@/lib/onboarding'
import { resolveDiscordHref } from '@/lib/discord-utils'
import { appVersion } from '@/lib/version'

interface NavLinkProps {
  href: string
  label?: string
  icon?: LucideIcon
  children?: React.ReactNode
  isActive: boolean
  onClick?: () => void
  className?: string
  disabled?: boolean
}

/** Icon + text label shared by every navigable sidebar item. */
function NavItemContent({ icon: Icon, label }: { icon?: LucideIcon; label: string }) {
  return (
    <>
      {Icon && <Icon className={styles.navIcon} size={16} aria-hidden="true" focusable="false" />}
      <span className={styles.linkLabel}>{label}</span>
    </>
  )
}

function NavLink({
  href,
  label,
  icon,
  children,
  isActive,
  onClick,
  className = '',
  disabled,
}: NavLinkProps) {
  return (
    <Link
      href={href}
      className={`${styles.link} ${isActive ? styles.activeLink : ''} ${disabled ? styles.setupDisabled : ''} ${className}`}
      onClick={disabled ? undefined : onClick}
      aria-current={isActive ? 'page' : undefined}
      aria-disabled={disabled}
    >
      {label ? <NavItemContent icon={icon} label={label} /> : children}
    </Link>
  )
}

function SidebarButton({
  onClick,
  label,
  icon,
  className = '',
}: {
  onClick: () => void
  label: string
  icon?: LucideIcon
  className?: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`${styles.link} ${styles.sidebarButton} ${className}`}
    >
      <NavItemContent icon={icon} label={label} />
    </button>
  )
}

function ExternalNavLink({
  href,
  label,
  icon,
  descriptionId,
  onClick,
}: {
  href: string
  label: string
  icon?: LucideIcon
  /** Id of a visually hidden element announcing that the link opens in a new tab. */
  descriptionId: string
  onClick?: () => void
}) {
  return (
    <a
      href={resolveDiscordHref(href, typeof navigator !== 'undefined' ? navigator.userAgent : '')}
      suppressHydrationWarning
      target="_blank"
      rel="noopener noreferrer"
      className={styles.link}
      aria-describedby={descriptionId}
      onClick={onClick}
    >
      <NavItemContent icon={icon} label={label} />
      <ExternalLink
        className={styles.externalIcon}
        size={12}
        aria-hidden="true"
        focusable="false"
      />
    </a>
  )
}

function NavGroup({
  id,
  label,
  children,
}: {
  id: string
  label: string
  children: React.ReactNode
}) {
  return (
    <div role="group" aria-labelledby={id} className={styles.navGroup}>
      <div id={id} className={styles.navGroupLabel}>
        {label}
      </div>
      <div className={styles.navGroupLinks}>{children}</div>
    </div>
  )
}

interface SidebarProps {
  onLinkClick?: () => void
  session?: Session | null
  feedbackUrl?: string
  userGuideUrl?: string
}

export default function Sidebar({
  onLinkClick,
  session: propSession,
  feedbackUrl,
  userGuideUrl,
}: SidebarProps) {
  const pathname = usePathname()
  const { data: hookSession } = useSession()
  const session = propSession || hookSession

  if (!session?.user) return null

  const onboardingStatus = getOnboardingStatus(session)
  const isSetupComplete = onboardingStatus === OnboardingStatus.COMPLETE
  const userId = session.user.id

  const checkActive = (path: string) => {
    if (!pathname) return false
    if (path === '/') return pathname === '/'
    return pathname === path || pathname.startsWith(`${path}/`)
  }

  return (
    <div className={styles.navWrapper}>
      <nav className={styles.nav}>
        {isSetupComplete ? (
          <MainSection
            userId={userId}
            checkActive={checkActive}
            onLinkClick={onLinkClick}
            feedbackUrl={feedbackUrl}
            userGuideUrl={userGuideUrl}
          />
        ) : (
          <OnboardingSection
            status={onboardingStatus}
            checkActive={checkActive}
            onLinkClick={onLinkClick}
          />
        )}
      </nav>

      <div className={styles.footer}>
        <UserSection
          user={session.user}
          isActive={checkActive('/profile')}
          checkActive={checkActive}
          onLinkClick={onLinkClick}
        />
        <div className={styles.copyright}>
          &copy; {new Date().getFullYear()} Nathan Perkins &amp; Steven Case &middot; v{appVersion}
        </div>
      </div>
    </div>
  )
}

function MainSection({
  userId,
  checkActive,
  onLinkClick,
  feedbackUrl,
  userGuideUrl,
}: {
  userId: string
  checkActive: (p: string) => boolean
  onLinkClick?: () => void
  feedbackUrl?: string
  userGuideUrl?: string
}) {
  const idPrefix = useId()
  const driverHubHref = `/drivers/${encodeURIComponent(userId)}`
  const newTabHintId = `${idPrefix}-new-tab-hint`

  return (
    <>
      <NavGroup id={`${idPrefix}-racing`} label="Racing">
        <NavLink
          href="/"
          label="Home"
          icon={House}
          isActive={checkActive('/')}
          onClick={onLinkClick}
        />
        <NavLink
          href="/events"
          label="Events"
          icon={Calendar}
          isActive={checkActive('/events')}
          onClick={onLinkClick}
        />
        <NavLink
          href={driverHubHref}
          label="Driver Hub"
          icon={Flag}
          isActive={checkActive(driverHubHref)}
          onClick={onLinkClick}
        />
      </NavGroup>

      <NavGroup id={`${idPrefix}-community`} label="Community">
        <NavLink
          href="/roster"
          label="Roster"
          icon={Users}
          isActive={checkActive('/roster')}
          onClick={onLinkClick}
        />
        <NavLink
          href="/hall-of-fame"
          label="Hall of Fame"
          icon={Award}
          isActive={checkActive('/hall-of-fame')}
          onClick={onLinkClick}
        />
        <NavLink
          href="/trophy-room"
          label="Trophy Room"
          icon={Trophy}
          isActive={checkActive('/trophy-room')}
          onClick={onLinkClick}
        />
        <NavLink
          href="/expectations"
          label="Team Expectations"
          icon={FileText}
          isActive={checkActive('/expectations')}
          onClick={onLinkClick}
        />
      </NavGroup>

      <NavGroup id={`${idPrefix}-app`} label="App">
        {userGuideUrl && (
          <ExternalNavLink
            href={userGuideUrl}
            label="User Guide"
            icon={BookOpen}
            descriptionId={newTabHintId}
            onClick={onLinkClick}
          />
        )}
        <NavLink
          href="/changelog"
          label="Changelog"
          icon={RotateCcwClock}
          isActive={checkActive('/changelog')}
          onClick={onLinkClick}
        />
        {feedbackUrl && (
          <ExternalNavLink
            href={feedbackUrl}
            label="Feedback"
            icon={MessageSquare}
            descriptionId={newTabHintId}
            onClick={onLinkClick}
          />
        )}
      </NavGroup>
      {(userGuideUrl || feedbackUrl) && (
        // `hidden` keeps the hint out of browse mode; aria-describedby still reads it.
        <span id={newTabHintId} hidden>
          Opens in a new tab
        </span>
      )}
    </>
  )
}

function OnboardingSection({
  status,
  checkActive,
  onLinkClick,
}: {
  status: OnboardingStatus
  checkActive: (p: string) => boolean
  onLinkClick?: () => void
}) {
  const needsExpectations = status === OnboardingStatus.NO_EXPECTATIONS
  const needsProfile = status === OnboardingStatus.NO_CUSTOMER_ID

  return (
    <>
      <div className={styles.setupHeader}>Account Setup</div>

      <NavLink
        href="/expectations"
        label="1. Team Expectations"
        icon={FileText}
        isActive={checkActive('/expectations')}
        className={`${styles.setupStep} ${!needsExpectations ? styles.completedStep : styles.currentStep}`}
        onClick={onLinkClick}
      />

      <NavLink
        href="/profile"
        label="2. Set Up Your Profile"
        icon={UserPen}
        isActive={checkActive('/profile')}
        className={`${styles.setupStep} ${needsProfile ? styles.currentStep : ''}`}
        disabled={needsExpectations}
        onClick={onLinkClick}
      />
    </>
  )
}

function UserSection({
  user,
  isActive,
  checkActive,
  onLinkClick,
}: {
  user: Session['user']
  isActive: boolean
  checkActive: (path: string) => boolean
  onLinkClick?: () => void
}) {
  return (
    <div className={styles.userSection}>
      <NavLink href="/profile" isActive={isActive} onClick={onLinkClick}>
        <div className={styles.userInfo}>
          {user?.image ? (
            <Image
              src={user.image}
              alt={user.name || 'User'}
              width={32}
              height={32}
              className={styles.avatar}
            />
          ) : (
            <UserRound className={styles.navIcon} size={16} aria-hidden="true" focusable="false" />
          )}
          <span className={styles.welcome}>{user?.name}</span>
        </div>
      </NavLink>
      {user.role === 'ADMIN' && (
        <NavLink
          href="/admin"
          label="Admin Panel"
          icon={ShieldCheck}
          isActive={checkActive('/admin')}
          onClick={onLinkClick}
          className={styles.adminLink}
        />
      )}
      <SidebarButton onClick={() => signOut({ callbackUrl: '/' })} label="Sign Out" icon={LogOut} />
    </div>
  )
}
