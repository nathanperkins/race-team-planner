# Discord Notifications

**Status:** Shipped (v1.11)

## Goal

Keep the racing community informed and coordinated in Discord with timely, readable, noise-free notifications covering newly discovered events, event and team preparation threads, weekly weekend schedules, verified team race results, member registrations, roster updates, and new member onboarding.

## Non-Goals

- **No push-notification spam**: Automated channel announcements and thread updates are posted silently without `@everyone` or `@here` pings so members are never flooded by background syncs or routine signups.
- **No duplicate race results in discussion threads**: Post-race result announcements belong exclusively in the main notifications channel and are never mirrored into event or team preparation threads.
- **No manual Discord thread management required for routine updates**: Event and team threads are updated in place when rosters, car classes, strategy links, or sporting pit rules change rather than spawning duplicate threads for the same event or team slot.

## Domain Rules & Invariants

1. **New Events Discovered**
   - **Shortened Series-Grouped Digest Format**: Announces newly discovered iRacing events in a consistent compact digest regardless of event count, grouping events by series (ordered chronologically by earliest upcoming event date, then alphabetically by series name).
   - **Series Headers & Compact Week Bullets**: Each series header displays the series name, race duration (or duration range when weeks vary), alphabetically sorted deduplicated car classes, and the multi-week count when more than one event drops for that series. Each bullet beneath the header links directly to the event page with its iRacing week label (`Wk N` when known), track (and configuration), date (`<t:...:D>`), and week duration if weeks vary—intentionally omitting individual race timeslots and volatile forecast weather.
   - **Orphan-Safe Chunking & Discord Limits**: Large season rollouts split cleanly across continuation embeds (`(cont.)`) without leaving any orphaned series header at the end of an embed. Every series header stays paired with at least its first event line, any series spanning an embed boundary repeats its bold header with `(cont.)`, a single-event announcement includes a validated `"View Event"` link button, and every embed remains safely within Discord's 4,096-character description limit and 6,000-character combined embed limit.
   - **Resilience to Unusual or Invalid Dates**: Events with missing or invalid dates are formatted safely as `Unscheduled` and sorted after dated events without crashing or emitting `NaN` timestamps; pre-anchor dates format cleanly without requiring an iRacing calendar week.
   - **Season-Replacement Reconciliation**: When iRacing republishes an upcoming event under a replacement Season ID with matching series, race week, track, and schedule after the initial season disappears, the existing event is updated in place rather than triggering a duplicate discovery alert.
   - **Full-Season Ingestion & Scheduled Digest Batching**: All upcoming weeks in published team seasons are ingested without a 30-day sync cutoff, and newly discovered synced upcoming events queue for a single scheduled digest (defaulting to once daily at 4 PM PT, configurable to weekly cadence). Manual admin syncs queue new discoveries without sending immediate channel alerts, failed digest deliveries stay queued for automatic retry in the remaining dispatch window, and initial empty-database bootstrap syncs never spam Discord.

2. **Event Threads, Team Threads & Pit Rules**
   - **Event Discussion Thread**: Each event maintains a pinned starter overview summarizing track, weather when known, sporting pit rules summary when known (omitted when the ruleset is unknown or unset), all race timeslots, sorted car classes, and per-timeslot team rosters (including average Strength of Field, assigned drivers, team thread links when available, and unassigned drivers grouped by class). Long rosters split cleanly into continuation embeds (`(cont.)`).
   - **Team Preparation Thread**: Each assigned team in a race timeslot receives a dedicated thread (labeled with the team's alias when set, otherwise its official name) displaying team name, car class, race start time, assigned crew (or a notice when no drivers remain registered), track and weather when known, and sporting pit rules summary whenever the event's sporting ruleset is known (including confirmed Global / Default pit rules as well as series-specific rulesets such as IMSA, NEC, or DTM; omitted when unknown or unset).
   - **Strategy Plan Links & Change Notifications**: When a team slot has a valid `https://` iRacePlan strategy URL configured (either entered manually by an admin or auto-populated via [iRacePlan sync](./iraceplan-sync.md)), the team thread includes both a `Strategy Plan` field (`Open in iRacePlan`) and an `"Open iRacePlan"` action button alongside a `"View Main Event Thread"` button when linked. Whenever a strategy link is **added, updated, or cleared** on an upcoming race team slot that already has a Discord team thread—whether manually by an admin or auto-populated by iRacePlan sync—the team thread overview and action buttons are refreshed and a silent notification message is posted in that team thread announcing the strategy link change (with no `@everyone` or `@here` pings). Unchanged repeat syncs and historical backfill for completed past races never refresh threads or post notifications. Invalid or non-iRacePlan URLs are ignored and never rendered.
   - **Roster Change Summaries**: Driver additions, moves between teams, unassignments, team car class changes, and race drops post a concise `Roster Changes` summary embed silently to the event thread and to each affected team's thread, noting the race timeslot, the actor, and—for drops—the driver's car class, prior team, and any remaining timeslot registrations.

3. **Weekly Schedule Summary**
   - Summarizes upcoming events starting in the next 7 days in the main notifications channel (skipped during maintenance mode or when no upcoming events exist).
   - Displays one embed per upcoming event with a link to the event page, track, weather (`Unknown` when unavailable), chronologically sorted race timeslots, alphabetically sorted car classes, and alphabetically sorted registered drivers (mentioning linked Discord accounts, or showing a friendly prompt inviting the first driver when no one has registered yet).
   - Respects Discord's per-message embed count limits by batching into multiple silent messages when needed.

4. **Race Results Announcements**
   - Posted silently and exclusively to the main notifications channel for newly synced, participation-eligible verified team results.
   - Highlights the team name, event name, track (and configuration), car class, split Strength of Field, race duration when known, class finish, overall finish, laps completed, total incidents, and alphabetically sorted drivers (gracefully summarizing overflow with `...and N more`). DNF and Disqualified runs surface their status and reason clearly without awarding trophies.
   - **Honors & Clean-Driving Recognition**: Finished, non-disqualified runs highlight earned **Podium Trophies** (1st–3rd in class, with matching gold/silver/bronze styling) and **Dentistry Awards** (clean driving: Gold ≤ 2x/hr, Silver ≤ 3x/hr, Bronze ≤ 4x/hr, with race duration rounded up to the nearest 5 minutes), displaying both badges together on dual-award races along with the clean-driving incident rate and summary.
   - **Action Links**: Includes validated link buttons for the official **iRacing Result**, **View Event** when linked to a planner event, and **View Trophy Room** (deep-linking to the earned award only when the result qualified for a Podium or Dentistry award).

5. **Registration & Onboarding Notifications**
   - **Race Registration**: When a member registers for a race timeslot, posts a silent announcement in the main notifications channel showing the driver, event, track, race time, car class, current racers signed up in the same class, concise `"How to Sign Up"` instructions (with an optional User Guide link), and `"View Event"` / `"View Thread"` buttons, while also posting a concise confirmation in the event discussion thread.
   - **Class Changes & Drops**: Changing car class or dropping from a timeslot posts structured `Roster Changes` notices to the relevant event and team threads while keeping thread overviews up to date.
   - **Member Onboarding**: Posted once silently to the main notifications channel when a member completes onboarding by linking their iRacing Customer ID, displaying their Discord mention (or name), iRacing Customer ID, optional iRacing name, roster link, and—whenever the member is missing required iRacing team memberships—an admin callout listing the teams needing iRacing team invites.

## Executable Acceptance Criteria

See [e2e/features/discord-notifications.feature](../../e2e/features/discord-notifications.feature) for the executable pure-Node BDD scenarios covering new event announcements (shortened series-grouped format without timeslot clutter, orphan-safe chunking, and cross-year/date-edge resilience), event and team thread overviews with sporting pit rules, validated strategy links, and silent strategy-link change notifications, verified race result awards, weekly schedule summaries, and registration/onboarding notifications.
