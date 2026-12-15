# My Registrations (`/users/<id>/registrations`)

**Status:** Shipped (v1.11)

## Goal

Give signed-in members a personal schedule and race-history view at `/users/<id>/registrations` where they can manage upcoming signups, review synced race outcomes and official iRacing results, filter across timeframes, and inspect another member's registrations in read-only mode.

## Non-Goals

- **No Driver Hub profile summary or career analytics yet**: This baseline documents the shipped My Registrations experience ahead of evolving it into the Driver Hub (#446).
- **No new signup creation on this page**: Members browse open events and create new registrations on Events (`/events`); this page focuses on reviewing and managing existing registrations and completed race history.
- **No non-qualifying runs counted toward club standings**: Solo entries and races without a club teammate remain visible here for personal history and transparency, but never count toward Hall of Fame or Trophy Room eligibility.

## Domain Rules & Invariants

1. **Access, Viewing Scope & Legacy Route**
   - `/users/<id>/registrations` requires a signed-in, fully onboarded member.
   - Signed-out visitors are redirected to `/login`.
   - Signed-in members who have not completed onboarding are redirected into the onboarding tunnel (`/expectations` or `/profile`) and cannot bypass onboarding via `/users/<id>/registrations`.
   - Requesting a malformed or unknown member identifier returns Not Found.
   - Viewing one's own page displays the heading `"My Registrations"` and enables self-service controls for upcoming signups.
   - Viewing another member's page displays `"<Member Name>'s Registrations"`. Regular members view another member's page in read-only mode (without inline edit, drop, or calendar actions), while club admins retain edit permissions.
   - The legacy route `/users/<id>/signups` redirects cleanly to `/users/<id>/registrations`.

2. **Timeframe Presets & Shareable Filters**
   - Four timeframe presets control which entries are loaded and how they are ordered:
     - **Upcoming & Recent** (default): upcoming registrations plus completed registrations and synced results from the last 7 days, ordered earliest-first.
     - **Upcoming**: upcoming registrations only, ordered soonest-first.
     - **Completed**: completed registrations and synced race results (including spontaneous or admin-imported team runs without a prior planner signup), ordered newest-first, paired with a `"Hall of Fame"` link to `/hall-of-fame`.
     - **All**: all upcoming and completed registrations and synced results, ordered chronologically.
   - Four secondary filters narrow the visible rows in place:
     - **Event / Track** search matching event name, track name, track configuration, and car class names (including configured aliases and original class names).
     - **Outcome** (`All Outcomes`, `Verified Team`, `Non-Qualifying (Solo / No Club Teammate)`, `Did Not Race`, and `Pending Sync`, substituting the configured club name when set). Outcome filtering is automatically disabled on the **Upcoming** preset or whenever the active timeframe contains no completed entries.
     - **Car Class** populated dynamically from car classes present in the active timeframe, combining aliased classes under their configured display name (with full original class names shown on hover) and disabled when none exist.
     - **Team** populated dynamically from assigned or verified teams present in the active timeframe (disabled when none exist).
   - Active timeframe and secondary filters persist in shareable URL query parameters (`filter`, `outcome`, `q`, `carClass`, `team`), display a live `"Showing X of Y"` summary count, and offer a one-click `"Clear Filters"` button whenever secondary filters are active (clearing secondary filters without resetting the selected timeframe).

3. **Outcome Badges, Official Results & Backup Timeslot Collapsing**
   - Completed and synced entries display a clear outcome badge with contextual tooltip explanations:
     - **`Verified Result`**: Eligible club team race counted toward team participation, noting team swaps, resolved unassigned teams, or timeslot swaps when official results differ from the original registration.
     - **`Solo Race`**: Non-qualifying solo entry.
     - **`No Club Teammate`** (or `No <Club> Teammate` when a club name is configured): Non-qualifying team race with fewer than two club drivers.
     - **`Did Not Race`**: Registered for a synced or sync-exhausted event without appearing in official iRacing results.
     - **`Pending Sync`**: Recently completed event still awaiting official iRacing results synchronization.
   - Entries linked to an official iRacing subsession include an external `"iRacing Result"` link opening the official iRacing results page in a new tab.
   - Spontaneous or admin-imported synced team runs without a prior planner signup still appear in Completed, All, and (when within 7 days) Upcoming & Recent views.
   - **Backup Timeslot Collapsing**: When a member registered for multiple timeslots of the same completed event and actually raced in one of them, unused backup availability timeslots collapse automatically so they are not double-counted. The filter summary displays an informational `"N backup timeslot(s) collapsed"` chip, and the raced event row displays a `"+N backup timeslot(s) collapsed"` subline.

4. **Upcoming Signups, Overlap Warnings & Inline Controls**
   - Upcoming signups display a link to Event Details, the track name, race start time formatted in the viewer's timezone, registered car class, and assigned team (or `"Team Unassigned"`).
   - **Schedule Overlap Warnings**: Whenever two upcoming registrations overlap in time, each overlapping row displays a `"Schedule Overlap"` warning banner identifying the conflicting race and time window. Exact back-to-back races (where one ends at the exact start time of the next) are not flagged as overlaps.
   - **Unlocked vs. Team-Assigned Controls**:
     - On editable upcoming registrations before teams are assigned, members can change car class (when the event offers multiple classes), switch race timeslot (when the event offers multiple timeslots), drop the registration (with confirmation), or export the race via `"Add to calendar"`.
     - Once teams are assigned for a race, race time and car class become read-only with tooltip guidance (`"Teams Assigned, contact an admin to change"`). When a member is assigned to a team, dropping is guarded by a team-assignment warning confirmation dialog.

5. **Empty States & Responsive Mobile Layout**
   - When a member has no entries in the selected timeframe, display a friendly empty message naming the member and timeframe (`"No registrations found for <Name>."`, `"No upcoming registrations found for <Name>."`, or `"No completed registrations found for <Name>."`) and disable empty filter dropdowns.
   - When secondary filters match zero rows, display `"No registrations match the current filters."` alongside a `"Clear Filters"` reset button.
   - On narrow/mobile viewports, the filter controls and registration rows stack cleanly into cards with zero horizontal overflow.

## Executable Acceptance Criteria

See [e2e/features/registrations.feature](../../e2e/features/registrations.feature) for the executable BDD scenarios covering access control, legacy route redirection, default Upcoming & Recent behavior with overlap warnings and recent outcomes, Completed history with collapsed backup timeslots and spontaneous runs, shareable multi-facet filtering and reset, Upcoming preset behavior, read-only viewing of another member's page, empty states, and mobile layout.
