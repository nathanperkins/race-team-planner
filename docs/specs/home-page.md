# Pit Wall Home (`/`)

**Status:** Shipped (v1.11)

## Goal

Give signed-in members a focused **Home** landing page at `/` that immediately surfaces their next upcoming race, personal upcoming schedule, open community signups, and latest team honors alongside their Rolling 1-Year Hall of Fame standing.

## Non-Goals

- **No inline registration mutations on Home**: Members do not sign up, edit registrations, or drop from races directly on `/`. All signup and roster changes stay on Event Details and My Registrations.
- **No sidebar section grouping yet**: Keep the primary navigation flat and only add `Home` above `Events`. Sidebar section grouping remains scoped to the Driver Hub work (#446).

## Domain Rules & Invariants

1. **Access & Onboarding**
   - `/` requires a signed-in, fully onboarded member.
   - Signed-out visitors requesting `/` are redirected to `/login`.
   - Signed-in members who have not completed onboarding are redirected into the onboarding tunnel (`/expectations` when Team Expectations have not yet been accepted, or `/profile` when their iRacing Customer ID has not yet been set) and cannot bypass onboarding via `/`.

2. **Sidebar Navigation**
   - Add a `Home` navigation link targeting `/` directly above `Events` in the flat sidebar.
   - Highlight `Home` as the active navigation item only when the member is on `/`, never when viewing `/events` or other sub-routes.

3. **Next Up Hero**
   - **Member with upcoming signups**: Highlight the member's soonest upcoming registered race with:
     - Event title and relative countdown to race start.
     - Track name and race start time formatted in the viewer's timezone.
     - Sporting ruleset badge when known (omitted when unset or default/none).
     - Registered car class, plus assigned team and crew members (or unassigned/open status).
     - Quick links to Event Details and, when configured for the team slot, the team strategy plan.
   - **Member with zero upcoming signups**: Display an empty-schedule hero containing:
     - The message `"No upcoming races on your schedule"`.
     - A `"Browse Upcoming Events"` call-to-action linking to `/events`.
     - A preview of the next upcoming community event when at least one upcoming community event is scheduled so the member can immediately jump into an open race; when no upcoming community events exist, omit the preview while keeping `"No upcoming races on your schedule"` and the `"Browse Upcoming Events"` link to `/events`.

4. **Your Schedule**
   - Show up to the **3 soonest** upcoming signups for the signed-in member, ordered chronologically.
   - Each entry displays the race/event title, car class, start time in the viewer's timezone, and clear status indicators:
     - `Assigned team` when placed on a race team, or `Open` when registered without a team assignment yet.
     - An `Overlap` warning can appear alongside an `Assigned team` or `Open` status whenever the race overlaps in time with another of the member's upcoming registered races.
   - Include a link to view all of the member's upcoming registrations.
   - When the member has no upcoming signups, display an empty state with inline calls-to-action to explore open events (`/events`) and view past registrations (`/users/<id>/registrations`).

5. **Open Signups**
   - Show up to the **4 soonest** upcoming community events, ordered chronologically.
   - Each entry displays the event title, start time, current signup count, sporting ruleset when known, a `Signed up` indicator when the signed-in member is already registered for that event, and a direct link to Event Details.
   - When no upcoming community events are posted yet, display an empty state (`"No upcoming community events are posted yet"`) with an inline `"Browse Events"` call-to-action linking to `/events`.

6. **Latest Team Honors & Hall of Fame**
   - Show up to the **3 most recent** trophy-eligible verified team finishes ordered newest-first, each displaying the finish position, team name, earned award badge(s), and a deep link to `/trophy-room?trophy=<id>` that opens directly into the Trophy Room inspect modal for that award.
   - When no verified team trophies exist yet, display an empty state (`"No verified team trophies yet"`) with an inline `"Visit the Trophy Room"` call-to-action linking to `/trophy-room`.
   - Display the signed-in member's **Rolling 1-Year Hall of Fame standing** (rank and eligible team race count, or an unranked zero-race prompt inviting them to join a team race to rank) with a direct link to `/hall-of-fame`.

7. **Pinned Events Strip**
   - When one or more upcoming events are actively pinned by an admin and have not been dismissed in the viewer's browser, display a compact **Pinned Events** strip below the Pit Wall header and directly above the **Next Up** hero (see [Pinned Events](./pinned-events.md) for chronological ordering, optional admin callout notes, `Signed up` indicator behavior, completion auto-hide, and per-browser dismissal rules).
   - When no active undismissed pinned events exist, omit the strip completely without altering **Next Up** or the chronological **Open Signups** list.

## Executable Acceptance Criteria

See [e2e/features/home-page.feature](../../e2e/features/home-page.feature) for the executable BDD scenarios covering access control, onboarding enforcement, populated Home states, empty-schedule states, no-upcoming-events and no-awards empty states, Trophy Room deep-linking, and mobile layout, and [e2e/features/pinned-events.feature](../../e2e/features/pinned-events.feature) for the Pit Wall **Pinned Events** strip scenarios.
