# iRacePlan Strategy Link Auto-Sync

**Status:** Draft — Ready for Spec Review

## Goal

Automatically discover and attach iRacePlan strategy links to upcoming club race team slots—and support a one-time backfill for historical races—so drivers can jump directly into their team's strategy plan from the planner and Discord team threads without requiring admins to copy and paste every link by hand.

## Non-Goals

- **No overwriting existing links**: Auto-sync only populates missing strategy links and never replaces or removes a manually entered or previously synced link.
- **No creating or editing plans inside iRacePlan**: The integration only reads planning metadata from iRacePlan; drivers and team leads continue authoring strategies directly in iRacePlan.
- **No Discord notifications for historical backfills**: Backfilling completed past races populates missing links quietly without posting or updating Discord notifications or team threads.
- **No per-team credentials**: A single club-level integration key covers all club teams visible to that account rather than requiring separate credentials per team.

## Domain Rules & Invariants

1. **Optional Integration & Visible Failure Reporting**
   - **Unconfigured (Silent No-Op)**: Auto-sync is optional and performs a clean, silent no-op with no errors or alerts whenever the iRacePlan integration is not configured.
   - **Single Club Credential**: A single configured integration key covers all club teams the account has visibility into.
   - **Configured but Failing (Non-Blocking & Visibly Reported)**: If the external iRacePlan service is unreachable, returns an authentication or API error, or is rate-limited, strategy link sync does **not** abort event sync or results sync and never modifies any existing strategy links—while visibly recording and surfacing the failure to admins (visible in Admin sync status and manual sync feedback, and escalating to admin alerting on sustained scheduled-sync failures, consistent with existing sync failure reporting).

2. **Automatic Matching for Upcoming Race Teams**
   - Runs automatically during periodic sync and also supports an admin-triggered manual sync, targeting **upcoming** race team slots that do not yet have a strategy link.
   - Only considers **team** plannings and ignores individual/solo plannings.
   - Matches a planning onto an upcoming race team slot using deterministic criteria:
     - **Team identity**: The planning matches the same iRacing team identity as the race team (reconciling sign conventions cleanly so matching iRacing team IDs always align).
     - **Timeslot window**: The planning's start time falls within the race timeslot start window.
     - **Track match**: The planning's track matches the event's track.
     - **Series/event disambiguation**: If multiple events ever share the same track and timeslot, series/event name comparison is used to disambiguate the intended event.
   - **Ambiguity Safety**: If multiple conflicting plannings still match the same upcoming team and timeslot after series/event name disambiguation (genuinely ambiguous), auto-sync skips linking that slot rather than guessing which plan is active.
   - **URL Safety**: Only validated `https://iraceplan.com/plannings/<id>` strategy links are stored by auto-sync (manual admin links continue to follow standard iRacePlan URL validation); unsafe, malformed, or non-iRacePlan URLs are rejected.

3. **Non-Destructive Override & Admin UI Callout**
   - Auto-sync **only** populates a strategy link when a race team slot currently has no link—it **never** overwrites a **manually entered or previously synced** strategy link.
   - Admins can still manually enter, edit, or clear an iRacePlan strategy link on a race team slot at any time.
   - When iRacePlan auto-sync is enabled, the admin strategy-link editing UI displays a clear **callout** informing admins that strategy links are automatically synced for upcoming teams and that manual entries are preserved rather than overwritten.
   - When the iRacePlan integration is not configured, this callout is not shown.

4. **Discord Team Thread Updates**
   - When auto-sync newly populates a strategy link on an upcoming race team slot that already has a Discord team thread, it triggers the team-thread overview/button refresh and one-time silent thread notification defined in [Discord Notifications](./discord-notifications.md).
   - Subsequent sync runs where the strategy link is unchanged—and historical backfills for completed past races—make no thread overview edits and never repeat or post strategy-link notifications.

5. **One-Time Historical Backfill**
   - Supports a one-time historical backfill mode (with both **dry-run** preview and **apply** modes) to populate missing strategy links on completed past race team slots from available historical plannings.
   - **Skips Empty Post-Race Shells**: Historical backfill only links plannings that contain at least one configured strategy, ignoring empty planning shells automatically created by iRacePlan after a race finishes.
   - Applies the same team identity, timeslot start window, track match, series/event disambiguation, ambiguity safety, and URL safety rules as upcoming sync.
   - Never overwrites an existing manually entered or previously synced strategy link on a past race team slot, and never posts notifications or updates Discord team threads for completed past races during backfill.

## Executable Acceptance Criteria

See [e2e/features/iraceplan-sync.feature](../../e2e/features/iraceplan-sync.feature) for the executable BDD scenarios covering upcoming auto-linking with Discord team-thread updates, non-destructive preservation of manually entered and previously synced links, idempotent repeat syncs, non-match filtering, series/event disambiguation and ambiguity safety, unconfigured silent no-op handling, visible failure reporting on external API errors, historical backfill skipping empty post-race shells, and separate enabled/disabled admin strategy-link editor callout states. See [e2e/features/discord-notifications.feature](../../e2e/features/discord-notifications.feature) for the team-thread strategy-link change notification scenario covering manual admin edits and auto-sync discovery.
