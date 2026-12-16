# Pinned Events

**Status:** Shipped (v1.12)

## Goal

Allow club admins to pin upcoming events (such as major iRacing Special Events or custom team endurance races) with an optional short callout note so they are prominently surfaced across **Pit Wall (`/`)**, the **Events list (`/events`)**, and a member's own **Driver Hub (`/drivers/<id>`)** weeks in advance, while allowing each member to dismiss pinned callouts locally in their browser once acknowledged. Admins may also explicitly opt in from the pin modal to share an Event Spotlight post in Discord without making routine pinning noisy.

## Non-Goals

- **No separate "special event" classification**: Admins can pin any upcoming synced or manually created event without introducing a separate event category or flag.
- **No automatic Discord notifications on pin changes**: Routine pinning, editing a pin note, unpinning, or carrying over a pin during event merge never triggers automatic Discord notifications or thread updates. Posting a Discord Event Spotlight requires explicit opt-in from the admin pin dialog.
- **No cross-device dismissal sync or restore UI**: Dismissals are stored locally per browser and keyed strictly to the dismissed event, with no persistent "Show dismissed" link or banner on Pit Wall, Events, or Driver Hub; dismissed events remain accessible in their normal chronological week on `/events`.
- **No destructive cleanup of past pins**: Completed events are automatically excluded from pinned displays without requiring admins or background jobs to clear stored pin metadata.

## Domain Rules & Invariants

1. **Eligibility, Multiplicity, Ordering & Optional Pin Note**
   - Any upcoming event (synced iRacing or manual custom event) can be pinned by an admin; non-admin members cannot pin, edit pin notes, or unpin events.
   - Multiple events can be pinned simultaneously (for example, overlapping preparation windows across back-to-back special events), ordered chronologically by event start time (soonest first) with stable tie-breaking.
   - Admins may optionally attach a short plain-text callout note (up to 140 characters, trimmed) when pinning or editing an existing pin, or leave the note blank for a lightweight pin.

2. **Non-Destructive Auto-Hide After Completion**
   - Once a pinned event has ended (past its final race end time), it is automatically hidden from the pinned sections on Pit Wall (`/`), `/events`, and a member's own Driver Hub (`/drivers/<id>`), from active `Pinned` badges in the weekly schedule, and from the active pinned events overview on `/admin`.
   - Underlying pin metadata remains intact rather than being destructively cleared when an event completes.

3. **Pit Wall (`/`) Pinned Events Strip**
   - When one or more active, undismissed pinned events exist, display a compact **Pinned Events** strip below the Pit Wall header and directly above the **Next Up** hero (see [Pit Wall Home](./home-page.md)).
   - Present a single visible pinned event as a compact full-width banner; when two or more are visible, arrange them in a responsive multi-column strip on desktop and stack cleanly on mobile without horizontal overflow.
   - Each pinned event card displays:
     - A `Pinned` badge.
     - Event name, track, start date/countdown, current signup count, and sporting ruleset badge when known.
     - The optional admin pin note when set.
     - A `Signed up` indicator when the signed-in member is already registered for that event (remaining visible until dismissed).
     - A direct link to Event Details.
     - A `Dismiss` control.
   - When no active pinned events exist—or all active pinned events have been dismissed in the viewer's browser—omit the strip completely.
   - Preserve the existing chronological **Open Signups** list rules on Pit Wall (up to 4 soonest upcoming community events).

4. **Events List (`/events`) Pinned Events Section**
   - When one or more active, undismissed pinned events exist, display a dedicated **Pinned Events** section above the weekly grid / sorted events panel using standard event row cards (showing timeslots, car classes, license eligibility, signup counts, a `Registered` indicator when signed up, the optional admin pin note when set, and a `Dismiss` control) that open Event Details on click.
   - **Filter Independence**: The **Pinned Events** section remains visible on `/events` regardless of active search, date range, car class, racer, registration, or eligibility filters.
   - **Chronological Schedule Completeness**: Pinned events also remain in their normal chronological week cards with a subtle `Pinned` badge while active, so weekly schedules never appear incomplete.

5. **Driver Hub (`/drivers/<id>`) Pinned Events Strip**
   - When viewing one's **own** Driver Hub on the **`Upcoming & Recent`** tab, display the same compact **Pinned Events** strip directly above **Upcoming Schedule** whenever one or more active, undismissed pinned events exist (see [Driver Hub](./registrations.md)).
   - Reuse the same card layout and content as Pit Wall: single full-width banner vs. responsive multi-column desktop grid (stacking cleanly on mobile without horizontal overflow), `Pinned` badge, countdown, sporting ruleset badge when known, `Signed up` indicator when registered, track, viewer-timezone start time, signup count, optional admin pin note, direct Event Details link, and `Dismiss` control.
   - Omit the strip completely when zero active pinned events exist or all active pins have been dismissed in the viewer's browser.
   - Never display the strip on the **`Scheduled`** or **`Completed`** tabs, and never display it when viewing a read-only teammate Driver Hub.

6. **Per-Browser Dismissal**
   - Dismissing a pinned event on Pit Wall (`/`), `/events`, or one's own Driver Hub (`/drivers/<id>`) immediately hides that event from the pinned display across **all three surfaces** in that browser.
   - Dismissals are stored locally in the viewer's browser and keyed strictly to the dismissed event:
     - Reloading or navigating between Pit Wall, `/events`, and Driver Hub preserves the dismissal.
     - Unpinning and re-pinning the same event does not re-surface it in a browser that already dismissed it.
     - Dismissing one pinned event leaves other active pinned events visible.
   - No leftover "Show dismissed" link or banner is displayed on any surface.
   - Dismissing a pinned event never hides the event from its normal chronological week on `/events`, from **Your Schedule**, from **Open Signups**, or from the member's own Driver Hub registrations.
   - Registered members continue seeing pinned events (with a `Signed up` / `Registered` badge) until they choose to dismiss them.

7. **Admin Management Controls & Opt-In Discord Spotlight**
   - **Event Details**: Admins viewing Event Details for any upcoming event (synced or manual) see a `Pin` / `Pinned` control in the header toolbar to pin the event with an optional note, edit an existing pin note, or unpin the event. Inside the pin dialog, admins may explicitly opt in via a checkbox (unchecked by default) to publish an Event Spotlight announcement in Discord (with customizable headline and message pitch, optional Discord discussion thread creation, live preview, and prior spotlight history with a re-post warning; see [Discord Notifications](./discord-notifications.md)). Non-admin members never see this control, and non-admin pin, spotlight, or unpin attempts are rejected.
   - **Admin Panel (`/admin`)**: The Event Management section includes a compact **Pinned Events** overview listing all currently active pinned events with their notes, latest Discord Spotlight attribution when announced, and quick actions to edit notes or unpin from one place.

8. **Event Merge Carryover & Zero Unsolicited Discord Side Effects**
   - When an admin merges a pinned manual custom event into an unpinned synced iRacing event, the pin state and optional pin note automatically carry over to the synced target event. If the synced target event is already pinned, the target event's existing pin state and note are preserved.
   - Prior Event Spotlight announcement metadata (latest timestamp and announcing admin) also carries over during event merge whenever the manual source has newer announcement metadata than the synced target event.
   - Routine pinning, editing a pin note, unpinning, and carrying over state during event merge never trigger unsolicited Discord notifications or thread updates; Spotlight failures preserve the saved pin state without recording announcement metadata.

## Executable Acceptance Criteria

See [e2e/features/pinned-events.feature](../../e2e/features/pinned-events.feature) for the executable BDD scenarios covering admin pinning with optional notes and zero automatic Discord side effects, opt-in manual Event Spotlight announcements with optional thread creation and partial-failure resilience, chronological Pit Wall display above Next Up, filter-independent `/events` Pinned Events display with weekly schedule `Pinned` badges, own Driver Hub `Upcoming & Recent` display with omission on `Scheduled`, `Completed`, and teammate hubs, cross-page per-browser dismissal across Pit Wall, Events, and Driver Hub keyed by event, completion auto-hide, Admin Panel management, non-admin access restrictions, event merge pin and spotlight carryover, and responsive mobile layout.
