# Sidebar & Application Navigation

**Status:** Shipped (v1.11)

## Goal

Give signed-in members predictable, scannable navigation across racing schedules, club community pages, and app resources on both desktop and mobile viewports, while consistently enforcing authentication, onboarding completion, and admin role boundaries.

## Non-Goals

- **No user-customizable or collapsible navigation groups**: Navigation groups stay fixed and expanded so primary destinations are always one click away.
- **No broken bookmarks when evolving `My Registrations` into `Driver Hub`**: The personal hub lives at the canonical `/drivers/<id>` address while legacy `/users/<id>/registrations` and `/users/<id>/signups` links redirect there permanently and preserve query parameters (see [Driver Hub](./registrations.md)).
- **No global search bar or notification inbox in the sidebar**: Navigation stays focused on core destinations, driver identity, and account actions.

## Domain Rules & Invariants

1. **Authentication, Maintenance & Onboarding Visibility**
   - Signed-out visitors (such as on the sign-in screen) and members blocked during maintenance mode (excluding the activating admin) do not see the application sidebar or mobile navigation header.
   - Signed-in members who have not completed onboarding do not see the grouped main navigation links. Instead, the sidebar displays an **Account Setup** checklist:
     - `1. Team Expectations` — highlighted as the current step while expectations remain unaccepted, then marked completed once accepted.
     - `2. Set Up Your Profile` — disabled until Team Expectations are accepted, then highlighted as the current step until the member saves their iRacing Customer ID.
   - During incomplete onboarding, the pinned footer retains the driver's profile link and `Sign Out` action (plus `Admin Panel` for admins) so a member can always sign out.

2. **Three Labeled Navigation Groups**
   - Signed-in, onboarded members see primary navigation organized into three clearly labeled groups on **both** the desktop sidebar and mobile navigation drawer:
     - **Racing**
       1. `Home`
       2. `Events`
       3. `Driver Hub` (links to the signed-in driver's canonical `/drivers/<id>` hub; legacy `/users/<id>/registrations` and `/users/<id>/signups` bookmarks permanently redirect there while preserving query parameters — see [Driver Hub](./registrations.md))
     - **Community**
       1. `Roster`
       2. `Hall of Fame`
       3. `Trophy Room`
       4. `Team Expectations`
     - **App**
       1. `User Guide` (external, shown only when configured)
       2. `Changelog`
       3. `Feedback` (external, shown only when configured)
   - Group labels read as section headings rather than links: they stay clearly legible against the sidebar background (meeting accessible contrast) while remaining visually distinct from and secondary to the links beneath them.
   - Each destination shows a recognizable icon next to its label.

3. **Persistent Desktop Sidebar & Responsive Mobile Drawer**
   - **Desktop**: A persistent left sidebar displays the application title at the top, the scrollable grouped navigation sections in the middle, and a pinned footer at the bottom alongside main page content.
   - **Mobile** (narrow viewports such as `390px` wide): The sidebar collapses off-screen behind a persistent top header bar showing the menu toggle (`Open sidebar`) and the application title.
   - Opening the mobile menu slides the navigation drawer into view over a dimmed backdrop overlay and prevents background scrolling or interaction until dismissed.
   - Both desktop and mobile drawers mirror the exact same `Racing`, `Community`, and `App` groups, link ordering, and `Driver Hub` label.
   - Selecting any navigation link, activating the close control (`Close sidebar`), or tapping the backdrop overlay closes the drawer automatically.
   - Both desktop and mobile navigation states render cleanly with zero horizontal page overflow.

4. **Active-Route Highlighting**
   - Navigation highlights the currently active destination so members always know where they are:
     - `Home` is highlighted **only** on the home landing page, never when visiting Events or other sections.
     - Section links (`Events`, `Driver Hub`, `Roster`, `Hall of Fame`, `Trophy Room`, `Team Expectations`, `Changelog`, driver profile, and `Admin Panel`) highlight on exact segment-boundary matches whenever the member is on that section or a nested page within it.
     - Viewing **another** member's Driver Hub (including members whose ID shares a prefix with the signed-in member's ID) never falsely highlights the signed-in member's own `Driver Hub` navigation link.
   - External links open in a new tab and are never highlighted as the active in-app destination.

5. **Role-Based Visibility & Pinned Footer**
   - The pinned footer displays, in exact order:
     1. The signed-in driver's identity/profile link (with avatar when available and display name)
     2. `Admin Panel` (visible **only** to club admins; never displayed to standard members)
     3. `Sign Out` (ends the session and returns the visitor to the sign-in screen)
        followed by the application version and copyright notice.

6. **Optional Configured External Links**
   - Optional club links (`User Guide` and `Feedback`) appear in the **App** group **only** when configured for the deployment; when unconfigured, they are omitted cleanly.
   - External links open in a new tab and are marked as opening in a new tab for both sighted and assistive-technology users. Discord deep links automatically adapt so desktop users can open the Discord app while mobile web browsers open the Discord web URL.

## Executable Acceptance Criteria

See [e2e/features/navigation.feature](../../e2e/features/navigation.feature) for the executable BDD scenarios covering signed-out hiding, onboarding checklist gating, desktop `Racing`/`Community`/`App` grouped navigation with optional `User Guide` and `Feedback` links, standard driver vs. admin pinned footer order and visibility, segment-boundary active-route highlighting (`Home`, `Events`, `Driver Hub`, permanent legacy registrations/signups redirects, and ignoring another member's Driver Hub), signing out from the footer, and mobile drawer open/close/backdrop/grouped-navigation dismissal without horizontal overflow.
