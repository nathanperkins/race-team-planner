# Sidebar & Application Navigation

**Status:** Shipped Baseline + Planned Target (#528 — Grouped Sidebar Navigation & `Driver Hub`)

## Goal

Give signed-in members predictable, scannable navigation across racing schedules, club community pages, and reference information on both desktop and mobile viewports, while consistently enforcing authentication, onboarding completion, and admin role boundaries.

## Non-Goals

- **No user-customizable or collapsible navigation groups**: Navigation groups stay fixed and expanded so primary destinations are always one click away.
- **No broken bookmarks when evolving `My Registrations` into `Driver Hub`**: The personal hub moves to the canonical `/drivers/<id>` address while legacy `/users/<id>/registrations` and `/users/<id>/signups` links redirect there cleanly and preserve query parameters (see [Driver Hub](./registrations.md)).
- **No global search bar or notification inbox in the sidebar**: Navigation stays focused on core destinations, driver identity, and account actions.

## Domain Rules & Invariants

### Current Shipped Behavior

1. **Authentication, Maintenance & Onboarding Visibility**
   - Signed-out visitors (such as on the sign-in screen) and members blocked during maintenance mode (excluding the activating admin) do not see the application sidebar or mobile navigation header.
   - Signed-in members who have not completed onboarding do not see the main navigation links. Instead, the sidebar displays an **Account Setup** checklist:
     - `1. Team Expectations` — highlighted as the current step while expectations remain unaccepted, then marked completed once accepted.
     - `2. Set Up Your Profile` — disabled until Team Expectations are accepted, then highlighted as the current step until the member saves their iRacing Customer ID.
   - During incomplete onboarding, the pinned footer retains the driver's profile link and `Sign Out` action (plus `Admin Panel` for admins) so a member can always sign out.

2. **Persistent Desktop Sidebar & Responsive Mobile Drawer**
   - **Desktop**: A persistent left sidebar displays the application title at the top, a scrollable list of navigation destinations in the middle, and a pinned footer at the bottom alongside main page content.
   - **Mobile** (narrow viewports such as `390px` wide): The sidebar collapses off-screen behind a persistent top header bar showing the menu toggle (`Open sidebar`) and the application title.
   - Opening the mobile menu slides the navigation drawer into view over a dimmed backdrop overlay and prevents background scrolling or interaction until dismissed.
   - Selecting any navigation link, activating the close control (`Close sidebar`), or tapping the backdrop overlay closes the drawer automatically.
   - Both desktop and mobile navigation states render cleanly with zero horizontal page overflow.

3. **Active-Route Highlighting**
   - Navigation highlights the currently active destination so members always know where they are:
     - `Home` is highlighted **only** on the home landing page, never when visiting Events or other sections.
     - Section links (`Events`, personal registrations / `Driver Hub`, `Roster`, `Hall of Fame`, `Trophy Room`, `Team Expectations`, `Changelog`, driver profile, and `Admin Panel`) highlight whenever the member is on that section or a nested page within it.
     - Viewing **another** member's personal registrations or Driver Hub page never falsely highlights the signed-in member's own personal hub navigation link.
   - External links open in a new tab and are never highlighted as the active in-app destination.

4. **Role-Based Visibility & Pinned Footer**
   - The pinned footer displays, in exact order:
     1. The signed-in driver's identity/profile link (with avatar when available and display name)
     2. `Admin Panel` (visible **only** to club admins; never displayed to standard members)
     3. `Sign Out` (ends the session and returns the visitor to the sign-in screen)
        followed by the application version and copyright notice.

5. **Optional Configured External Links**
   - Optional club links (`User Guide` and feedback — currently labeled `Report Feedback / Bugs` and shortened to `Feedback` in `#528`) appear **only** when configured for the deployment; when unconfigured, they are omitted cleanly.
   - External links open in a new tab. Discord deep links automatically adapt so desktop users can open the Discord app while mobile web browsers open the Discord web URL.

6. **Current Shipped Navigation Structure (Baseline)**
   - Primary flat list: `Home`, `Events`, `My Registrations`, `Roster`, `Hall of Fame`, and `Trophy Room`.
   - Divided reference list: `Team Expectations`, `User Guide` (when configured), `Changelog`, and `Report Feedback / Bugs` (when configured).
   - Pinned footer: driver profile link, `Admin Panel` (admins only), `Sign Out`, and version/copyright notice.

### Planned Target Behavior (#528 — Grouped Sidebar Navigation & `Driver Hub`)

7. **Three Labeled Navigation Groups**
   - Reorganize primary navigation into three clearly labeled groups on **both** the desktop sidebar and mobile navigation drawer:
     - **Racing**
       1. `Home`
       2. `Events`
       3. `Driver Hub` (renamed from `My Registrations`, linking to the signed-in driver's canonical `/drivers/<id>` hub; legacy `/users/<id>/registrations` and `/users/<id>/signups` links redirect there cleanly while preserving query parameters — see [Driver Hub](./registrations.md))
     - **Community**
       1. `Roster`
       2. `Hall of Fame`
       3. `Trophy Room`
     - **Info**
       1. `Team Expectations`
       2. `User Guide` (external, shown only when configured)
       3. `Changelog`
       4. `Feedback` (external, shortened from `Report Feedback / Bugs`, shown only when configured)

8. **Pinned Footer & Cross-Viewport Consistency**
   - The pinned footer preserves its exact order:
     1. Signed-in driver's profile / identity link
     2. `Admin Panel` (visible only to club admins)
     3. `Sign Out`
        followed by the version/copyright notice.
   - Both the desktop sidebar and the mobile navigation drawer mirror the exact same `Racing`, `Community`, and `Info` groups, ordering, and `Driver Hub` label, closing automatically upon link selection and fitting cleanly on mobile viewports with zero horizontal overflow.
   - All existing invariants — authentication and maintenance hiding (excluding the activating admin), Account Setup onboarding checklist gating, active-route highlighting (including ignoring another member's Driver Hub page), role-based `Admin Panel` visibility, and optional external link visibility — remain enforced.

## Executable Acceptance Criteria

See [e2e/features/navigation.feature](../../e2e/features/navigation.feature) for the executable BDD scenarios covering current shipped baseline behavior (signed-out hiding, onboarding checklist gating, standard driver vs. admin footer order and visibility, active-route highlighting including viewing another member's registrations, signing out from the footer, and mobile drawer open/close/backdrop/navigation dismissal without horizontal overflow) as well as the planned `#528` target scenarios (`Racing`/`Community`/`Info` groups with optional `User Guide` and `Feedback` links, `Driver Hub` navigation and legacy registrations/signups redirects, mobile grouped drawer parity, and standard driver vs. admin pinned footer visibility).
