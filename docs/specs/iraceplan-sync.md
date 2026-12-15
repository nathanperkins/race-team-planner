# iRacePlan Strategy Link Auto-Sync

**Status:** Draft — Ready for Spec Review

## Goal

Automatically discover and attach iRacePlan strategy links to upcoming club race team slots—and support a one-time backfill for historical races—so drivers can jump directly into their team's strategy plan from the planner and Discord team threads without requiring admins to copy and paste every link by hand.

## Non-Goals

- **No overwriting admin-curated links**: Auto-sync only populates missing strategy links and never replaces or removes a link entered by an admin.
- **No creating or editing plans inside iRacePlan**: The integration only reads planning metadata from iRacePlan; drivers and team leads continue authoring strategies directly in iRacePlan.
- **No Discord notifications for historical backfills**: Backfilling completed past races populates missing links quietly without posting or updating Discord notifications or team threads.
- **No per-team credentials**: A single club-level integration key covers all club teams visible to that account rather than requiring separate credentials per team.

## Domain Rules & Invariants

1. **Optional & Fail-Soft Integration**
   - Auto-sync is optional and cleanly no-ops whenever the iRacePlan integration is not configured.
   - A single configured integration key covers all club teams the account has visibility into.
   - If the external iRacePlan service is unreachable, returns an error, or is rate-limited, strategy link sync fails soft without blocking event sync, results sync, or modifying any existing strategy links.

2. **Automatic Matching for Upcoming Race Teams**
   - Runs automatically during periodic sync and also supports an admin-triggered manual sync, targeting **upcoming** race team slots that do not yet have a strategy link.
   - Only considers **team** plannings and ignores individual/solo plannings.
   - Matches a planning onto an upcoming race team slot only when all three criteria align:
     - **Team identity**: The planning matches the same iRacing team ID as the race team (reconciling sign conventions cleanly so matching iRacing team IDs always align).
     - **Timeslot window**: The planning's start time falls within the race timeslot window.
     - **Track sanity check**: The planning's track matches the event's track.
   - **Ambiguity Safety**: If multiple conflicting plannings match the same upcoming team and timeslot, auto-sync skips linking that slot rather than guessing which plan is active.
   - **URL Safety**: Only validated `https://iraceplan.com/plannings/<id>` strategy links are stored by auto-sync (manual admin links continue to follow standard iRacePlan URL validation); unsafe, malformed, or non-iRacePlan URLs are rejected.

3. **Non-Destructive Manual Override & Admin UI Callout**
   - Auto-sync **only** populates a strategy link when a race team slot currently has no link—it **never** overwrites a strategy link manually entered by an admin.
   - Admins can still manually enter, edit, or clear an iRacePlan strategy link on a race team slot at any time.
   - When iRacePlan auto-sync is enabled, the admin strategy-link editing UI displays a clear **callout** informing admins that strategy links are automatically synced for upcoming teams and that manual entries are preserved rather than overwritten.
   - When the iRacePlan integration is not configured, this callout is not shown.

4. **Discord Team Thread Updates**
   - When auto-sync newly discovers and populates a strategy link on an upcoming race team slot that already has a Discord team thread, it:
     - Refreshes the team thread's overview embed and action buttons so the strategy link and `"Open iRacePlan"` button appear automatically.
     - Posts a **one-time silent notification message** in that team thread announcing the newly linked strategy plan (with no `@everyone` or `@here` pings).
   - Subsequent sync runs where the strategy link is unchanged make no edits, trigger no redundant overview refreshes, and never repeat the discovery notification message.

5. **One-Time Historical Backfill**
   - Supports a one-time historical backfill mode (with both **dry-run** preview and **apply** modes) to populate missing strategy links on completed past race team slots from available historical plannings.
   - **Skips Empty Post-Race Shells**: Historical backfill only links plannings that contain at least one configured strategy, ignoring empty planning shells automatically created by iRacePlan after a race finishes.
   - Applies the same team identity, timeslot window, track sanity check, ambiguity safety, and URL safety rules as upcoming sync.
   - Never overwrites an existing manual strategy link on a past race team slot, and never posts discovery notifications or updates Discord team threads for completed past races during backfill.

## Executable Acceptance Criteria

See [e2e/features/iraceplan-sync.feature](../../e2e/features/iraceplan-sync.feature) for the executable BDD scenarios covering upcoming auto-linking with Discord team-thread refresh and one-time discovery notifications, non-destructive manual overrides, idempotent repeat syncs, non-match filtering, ambiguity safety, fail-soft unconfigured/unavailable handling, historical backfill skipping empty post-race shells, and the admin strategy-link editor callout.
