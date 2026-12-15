# My Races — Driver Hub (`/users/<id>/registrations`)

**Status:** Updating for v1.11 (#446 — Ready for Spec Review)

## Goal

Evolve `/users/<id>/registrations` (renamed to **My Races** in the sidebar) into a unified **Driver Hub** where signed-in members see their racing identity and clickable career KPI cards, manage upcoming signups from a calm landing view or dedicated upcoming schedule, and explore their full multi-season completed race log with Trophy Room–style timeframe filtering and expandable race telemetry drawers—while organizing primary sidebar navigation into grouped `Racing`, `Community`, and `Info` sections and preserving read-only teammate inspection and backward-compatible URLs.

## Non-Goals

- **No new signup creation on this page**: Members browse open events and create new registrations on Events (`/events`); this page focuses on reviewing and managing existing registrations and completed race history.
- **No non-qualifying runs counted toward club standings**: Solo entries and races without a club teammate remain visible here with full race telemetry for personal history and transparency, but never count toward Hall of Fame or Trophy Room eligibility.
- **No breaking URL changes**: The page remains at `/users/<id>/registrations` with the legacy `/users/<id>/signups` redirect intact, and legacy `?filter=all` bookmarks continue to resolve cleanly.

## Domain Rules & Invariants

1. **Grouped Sidebar Navigation (`Racing` / `Community` / `Info`) & Rename to `My Races`**
   - Primary sidebar navigation links are grouped cleanly into three labeled sections:
     - **Racing**: `Home`, `Events`, `My Races` (renamed from `My Registrations`; targets `/users/<id>/registrations`).
     - **Community**: `Roster`, `Hall of Fame`, `Trophy Room`.
     - **Info**: `Team Expectations`, `User Guide` (when configured), `Changelog`, `Feedback` (when configured).
   - The sidebar footer remains pinned at the bottom with the member profile link, admin-only `Admin Panel`, and `Sign Out`.
   - On mobile viewports, the grouped sidebar sections and pinned footer render cleanly inside the navigation drawer without horizontal overflow.

2. **Access, Viewing Scope & Legacy Route Compatibility**
   - `/users/<id>/registrations` requires a signed-in, fully onboarded member.
   - Signed-out visitors are redirected to `/login`.
   - Signed-in members who have not completed onboarding are redirected into the onboarding tunnel (`/expectations` or `/profile`) and cannot bypass onboarding via `/users/<id>/registrations`.
   - Requesting a malformed or unknown member identifier returns Not Found.
   - Viewing one's own page displays the member's own Driver Hub (`"My Races"` heading and own-profile context) and enables self-service controls for upcoming signups.
   - Viewing another member's page displays `"<Member Name>'s Races"` with a clear read-only teammate indicator for regular members (without inline edit, drop, or calendar actions), while club admins retain edit permissions.
   - The legacy route `/users/<id>/signups` redirects cleanly to `/users/<id>/registrations`.
   - Legacy `?filter=all` bookmarks map cleanly to the **Completed** tab with the **All-Time** timeframe selected so existing shared URLs never break.

3. **Driver Hub Header & Clickable KPI Summary Cards**
   - The header displays the member's identity: avatar, display name, synced iRacing license class and iRating badges when available, and a clear indicator distinguishing one's own hub from a read-only teammate view.
   - Three clickable KPI summary cards sit directly in the Driver Hub header:
     - **Hall of Fame**: Rolling 1-Year rank and verified team race count (or an unranked prompt when the member has zero eligible team races in the rolling 1-year window), linking to `/hall-of-fame`.
     - **Podiums**: Total podium count with `(Gold·Silver·Bronze)` tier breakdown (for example, `4G·3S·2B`) and double-award count (races earning both a Podium Trophy and a Dentistry Award), linking to `/trophy-room` filtered to that driver.
     - **Dentistry**: Total Dentistry Award count with matching `(Gold·Silver·Bronze)` tier breakdown (for example, `5G·4S·2B`) and an accessible hover/focus tooltip explaining the Dentistry Award clean-driving cutoffs (`Gold ≤ 2x/hr`, `Silver ≤ 3x/hr`, `Bronze ≤ 4x/hr` in finished, non-disqualified club team races), linking to `/trophy-room` filtered to that driver's Dentistry Awards view.

4. **Three Streamlined View Tabs**
   - Three focused view tabs replace the former four presets (removing the redundant `All` tab):
     - **`Upcoming & Recent`** _(default)_: Calm, distraction-free landing view with **no filter options box**. Displays the member's **Upcoming Schedule** cards (ordered soonest-first) followed by their **Recent Completed Races** from the last 7 days (ordered newest-first), paired with a `"View all completed races"` link that switches directly into the **Completed** tab.
     - **`Upcoming`**: Displays only the member's upcoming schedule cards ordered soonest-first and grouped into clear time buckets (such as **This Weekend**, **Next Week**, and **Later**).
     - **`Completed`**: Full multi-season completed and past race log ordered newest-first under **iRacing Season dividers** (for example, `2026 Season 4`, `2026 Season 3`), each showing per-season summary counts for races, verified runs, podiums, and dentistry awards.

5. **Upcoming Schedule Cards, Overlap Warnings & Inline Self-Service Controls**
   - Upcoming schedule cards display a link to Event Details, the track name, race start time formatted in the viewer's timezone, registered car class, assigned team and crew chips (or `"Team Unassigned"`), and direct links to the team's `iRacePlan` strategy plan and Discord team thread when available.
   - **Schedule Overlap Warnings**: Whenever two upcoming registrations overlap in time, each overlapping card displays a `"Schedule Overlap"` warning banner identifying the conflicting race and time window. Exact back-to-back races (where one ends at the exact start time of the next) are not flagged as overlaps.
   - **Unlocked vs. Team-Assigned Controls**:
     - On editable upcoming registrations before teams are assigned, members can change car class (when the event offers multiple classes), switch race timeslot (when the event offers multiple timeslots), export the race via `"Add to calendar"`, or drop the registration (with confirmation).
     - Once teams are assigned for a race, race time and car class become read-only with tooltip guidance (`"Teams Assigned, contact an admin to change"`). When a member is assigned to a team, dropping is guarded by a team-assignment warning confirmation dialog.

6. **Completed Tab Filters & Trophy Room–Style Timeframe Selector**
   - The **Completed** tab includes a Trophy Room–style **Timeframe filter** supporting four modes:
     - **Rolling** _(default mode)_: **`Last 90 Days` (default)**, `Last 6 Months`, `Last 1 Year`, and `Last 2 Years`.
     - **All-Time**: All recorded completed and past races across seasons.
     - **Year**: Selectable calendar year populated from years present in the member's race history.
     - **iRacing Season**: Selectable iRacing season (for example, `2026 Season 4`) populated from seasons present in the member's race history.
   - Alongside the timeframe selector, secondary filters narrow visible completed races in place:
     - **Search**: Matches event name, track name, track configuration, team name, driver name, and car class names (including configured aliases and original class names).
     - **Source**: `All`, `Registered` (linked to a planner signup), or `Spontaneous` (synced club or solo runs without a prior planner signup).
     - **Outcome**: `All Outcomes`, `Verified Team`, `Non-Qualifying (Solo / No Club Teammate)`, `Did Not Race`, and `Pending Sync` (substituting the configured club name when set).
     - **Car Class**: Populated dynamically from car classes present in the active timeframe, combining aliased classes under their configured display name (with full original class names shown on hover) and disabled when none exist.
     - **Team**: Populated dynamically from assigned or verified teams present in the active timeframe (disabled when none exist).
     - **Backup Timeslot Collapse Toggle**: Controls whether unused backup availability timeslots collapse into the raced event card (enabled by default).
   - Active tab, timeframe, and secondary filters persist in shareable URL query parameters, display a live `"Showing X of Y"` summary count, and offer a one-click **`Clear Filters`** button that resets all secondary filters and restores the timeframe back to **`Rolling · Last 90 Days`**.

7. **Compact Completed Race Cards, Expandable Telemetry Drawer & Outcome Taxonomy**
   - Each completed or past race renders as a calm, scannable compact card showing:
     - Race date and prominent **Finish Tile** (`P1/24`, `P4/18`, `DNF`, `DQ`, `DNS`, or `Pending` for un-synced races).
     - Event title, track name, aliased car class pill (hover/focus shows the original iRacing class name when aliased), and team name (or `Solo Entry`).
     - Clear **`Registered`** vs. **`Spontaneous`** source indicator distinguishing races linked to a planner signup from spontaneous club or solo runs.
     - Outcome badge with contextual tooltip explanation:
       - **`Verified Result`**: Eligible club team race counted toward team participation, noting team swaps, resolved unassigned teams, or timeslot swaps when official results differ from the original registration.
       - **`Solo Race`**: Non-qualifying solo entry.
       - **`No Club Teammate`** (or `No <Club> Teammate` when a club name is configured): Non-qualifying team race with fewer than two club drivers.
       - **`Did Not Race`**: Registered for a synced or sync-exhausted event without appearing in official iRacing results.
       - **`Pending Sync`**: Recently completed event still awaiting official iRacing results synchronization.
     - Compact Podium and/or Dentistry Award badges when earned, plus a `"+N backup timeslot(s) collapsed"` badge when applicable.
     - A **`Details`** / **`Hide`** expand toggle button on each card, complemented by a toolbar-level **`Expand all`** / **`Collapse all`** control on the **Completed** tab.
   - Expanding a completed race card opens an inline **telemetry drawer** revealing:
     - **Strength of Field (SOF)**, **Laps Completed**, **Incidents**, and **Clean Rate** (`x/hr`) — shown for **all raced outcomes**, including **`Solo Race`** and **`No Club Teammate`** entries as well as **`Verified Result`** entries.
     - **Crew & Stint Telemetry**: Teammates and drivers with individual laps completed and incidents when recorded.
     - **Registration Linkage Summary**: Summarizes registered vs. spontaneous linkage, including any collapsed backup timeslots when present.
     - **Direct Action Links**: **Event Details** (when linked to a planner event), external **iRacing Result** link opening the official iRacing results page in a new tab (when synced), and a **Trophy Room** deep link (when a Podium Trophy or Dentistry Award was earned).
   - **Backup Timeslot Collapsing**: When a member registered for multiple timeslots of the same completed event and actually raced in one of them, unused backup availability timeslots collapse automatically by default so they are not double-counted. The filter summary displays an informational `"N backup timeslot(s) collapsed"` chip, the raced card displays a `"+N backup timeslot(s) collapsed"` badge, and members can toggle backup collapsing in the **Completed** tab filters when they want to inspect unused slots.

8. **Empty States & Responsive Mobile Layout**
   - When a member has no entries in the active view or selected timeframe, display a friendly empty message naming the member and context and disable empty filter dropdowns.
   - When active filters on the **Completed** tab match zero rows, display an empty filter message alongside a **`Clear Filters`** reset button.
   - On narrow/mobile viewports, the grouped sidebar drawer, Driver Hub header and KPI cards, view tabs, filter controls, upcoming cards, compact completed cards, and expanded telemetry drawers stack cleanly with zero horizontal overflow.

## Executable Acceptance Criteria

See [e2e/features/registrations.feature](../../e2e/features/registrations.feature) for the executable BDD scenarios covering the shipped baseline My Registrations behaviors (access control, onboarding enforcement, legacy `/users/<id>/signups` redirect, overlap warnings, outcome badges, backup collapsing, read-only teammate viewing, empty states, and mobile layout) alongside the `@fixme` spec-first scenarios for the `#446` Driver Hub redesign and grouped sidebar navigation (`Racing` / `Community` / `Info`, `My Races` rename, clickable KPI cards with Dentistry tooltip, three streamlined tabs, Trophy Room–style Completed timeframe filtering with `Last 90 Days` default and `?filter=all` compatibility, iRacing Season dividers, compact cards with expandable telemetry drawers and `Expand all` / `Collapse all`, and mobile layout).
