# Changelog

The most notable changes to this project are documented here.

## Version 1.11 {#version-1.11}

**Released on <time datetime="2026-12-15">December 15, 2026</time>**

[14 issues completed][Milestone 21] by **[Nathan]**.

### Highlights

Version 1.11 introduces the **Pit Wall Home Page (`/`)** giving signed-in members an at-a-glance landing page with their Next Up race hero (countdown, sporting ruleset, assigned team & crew, Discord team thread, and iRacePlan link), personal upcoming schedule with overlap alerts, open community signups, and latest team honors paired with their Rolling 1-Year Hall of Fame standing (complete with accessible `?` explanatory card tooltips), redesigns My Registrations into the unified **Driver Hub (`/drivers/[id]`)** featuring a dark-motorsport identity hero with synced iRacing license/iRating badges and clickable **Hall of Fame**, **Podiums**, and **Dentistry** KPI cards (with accessible clean-driving cutoff tooltips), three streamlined tabs (filter-free ±14-day **Upcoming & Recent** landing view with active **Pinned Events** surfaced on one's own hub, filter-free full **Scheduled** list with overlap and pre-race readiness/eligibility warnings for missing iRacing team membership, license disqualification, and Safety Rating below `1.50`, and **Completed** with Trophy Room–style timeframe filtering defaulting to `Rolling · Last 90 Days`, iRacing Season dividers, compact race cards with expandable inline telemetry drawers for all raced outcomes, and `Expand all` / `Collapse all`), strictly read-only teammate views for all viewers including club admins, and full Playwright BDD coverage, reorganizes **sidebar and mobile drawer navigation into `Racing`, `Community`, and `Info` groups** with **`Driver Hub`** linking to `/drivers/[id]` (backed by query-preserving HTTP 308 permanent redirects from legacy `/users/[userId]/registrations` and `/users/[userId]/signups` URLs, shortened `Feedback` label, and segment-boundary-safe active highlighting), adds **Pinned Events** so club admins can pin upcoming events with optional 140-character callout notes onto a compact strip above Next Up on Pit Wall (`/`), inside **Upcoming & Recent** on a member's own Driver Hub (`/drivers/[id]`), and in a filter-independent **Pinned Events** section on `/events` (with weekly `Pinned` badges, shared cross-page per-browser dismissal across all three surfaces, non-destructive completion auto-hide, Event Details & `/admin` management controls, merge pin carryover, and zero Discord side effects), adds **Car Class aliases and multi-class combining** with an Admin **Car Class Management** section so admins can rename cryptic iRacing class names and unify duplicate/legacy classes across events, filters, search, registrations, Trophy Room, calendars, and Discord notifications (with full original class name hover tooltips), adds **automatic iRacePlan strategy link syncing via the iRacePlan Public API v1** (matching upcoming club teams deterministically by team ID, timeslot, `Event.iracingTrackId`/track name, and series disambiguation, preserving manual overrides, refreshing Discord team threads with silent one-time strategy-link notifications, surfacing admin status & manual sync triggers, and providing a safe dry-run/apply historical backfill CLI), adds a **Playwright BDD (`playwright-bdd`) end-to-end test harness** so user-facing flows can be authored as plain-English Gherkin `.feature` files and executed in real Chromium against a seeded PostgreSQL database both locally and in GitHub Actions CI, makes club branding **white-label ready via an optional `CLUB_NAME` environment variable** (defaulting to clean generic team/club copy across Home, Hall of Fame, Trophy Room, Roster, and Driver Hub), sorts **"New Events Discovered" Discord notifications** chronologically by iRacing week with clear week headers and orphan-safe chunking for multi-week rollouts, prevents **awkward car class pill truncation on `/events` cards** (`GTP` → `GT...`) with full-width bottom metadata rows and dynamic `+N` overflow measurement, begins **syncing and backfilling `Event.iracingTrackId`** from iRacing schedule data and `/data/track/get`, and completes the **Maintenance Mode PostgreSQL cleanup** removing the deprecated `RegistrationOutcome.NO_TEAM_FORMED` enum value after backfilling legacy rows to `DNS`.

### Navigation & Home

- **Show active Pinned Events on own Driver Hub** - Surfaced active, undismissed **Pinned Events** inside the **`Upcoming & Recent`** tab of a member's own **Driver Hub** (`/drivers/[id]`) directly above **Upcoming Schedule** via a shared `PinnedEventsStrip` component (1-card full-width banner vs. 2-column desktop grid, countdown, sporting ruleset badge, `Signed up` indicator, driver count, admin pin note, and `Event Details` link); skipped the query and omitted the strip on read-only teammate views as well as the `Scheduled` and `Completed` tabs, shared per-browser dismissal state seamlessly across Pit Wall (`/`), Events (`/events`), and Driver Hub, invalidated `/drivers` layout caches on pin/unpin/merge actions, and added Playwright BDD coverage ([#531](https://github.com/nathanperkins/race-team-planner/issues/531) by [Nathan])
- **Driver Hub redesign (`/drivers/[id]`)** - Evolved the legacy registrations table into a modular **Driver Hub** featuring a driver identity header (avatar, display name, synced iRacing license/Safety Rating/iRating badges, and clear own-hub vs. **Read-Only Teammate View** badge enforced for all teammate viewers including club admins), three clickable career KPI summary cards (**Hall of Fame** Rolling 1-Year rank & verified race count, **Podiums** with `(G·S·B)` breakdown and double-award count, and **Dentistry** with `(G·S·B)` breakdown and accessible clean-driving cutoff tooltip), three streamlined tabs (**Upcoming & Recent** ±14-day filter-free landing view, **Scheduled** filter-free full upcoming schedule under iRacing Season dividers, and **Completed** with Trophy Room–style timeframe modes defaulting to `Rolling · Last 90 Days`, Search/Source/Outcome/Car Class/Team filters, backup collapse toggle, `Expand all` / `Collapse all`, `Clear Filters` reset, and per-season summary counts), pre-race readiness & eligibility warnings (missing iRacing team membership, insufficient license class, and Safety Rating `< 1.50` at the exact required license tier) alongside schedule overlap warnings and unlocked vs. team-assigned self-service controls, compact completed cards with inline expandable telemetry drawers for all raced outcomes (including Solo Race and No Club Teammate), direct `/drivers/[id]` links across Pit Wall, Roster, Hall of Fame, and Trophy Room, and full Playwright BDD coverage ([#446](https://github.com/nathanperkins/race-team-planner/issues/446) by [Nathan])
- **Grouped sidebar navigation (`Racing`, `Community`, `Info`), `Driver Hub` label & permanent legacy redirects** - Reorganized the desktop sidebar and mobile navigation drawer into accessible `Racing` (`Home`, `Events`, `Driver Hub`), `Community` (`Roster`, `Hall of Fame`, `Trophy Room`), and `Info` (`Team Expectations`, optional `User Guide`, `Changelog`, optional `Feedback` shortened from `Report Feedback / Bugs`) groups while preserving the pinned footer order (`Profile → Admin Panel → Sign Out`) and Account Setup onboarding mode; updated active-route matching to enforce segment-boundary checks (so `/drivers/<id>2` never falsely highlights `/drivers/<id>`), activated HTTP 308 permanent redirects from `/users/[userId]/registrations` and `/users/[userId]/signups` to `/drivers/[id]` with query-parameter preservation and malformed-ID rejection, and shipped full Playwright BDD coverage in `e2e/features/navigation.feature` ([#528](https://github.com/nathanperkins/race-team-planner/issues/528) by [Nathan])
- **Pit Wall Home Page (`/`)** - Replaced the automatic `/` redirect with a dedicated authenticated Pit Wall landing page featuring a **Next Up** hero (countdown, track, start time, non-default sporting ruleset badge, car class, assigned team & crew roster, and direct Event Details / iRacePlan / Discord Team Thread links, plus an empty-schedule CTA and next community event preview when a member has no upcoming signups), **Your Schedule** (up to 3 upcoming signups with `Assigned team` / `Open` and independent `Overlap` badges, plus empty-state links to open events and past registrations), **Open Signups** (up to 4 upcoming community events with unique driver counts and `Signed up` indicators), and **Latest Team Honors** (3 most recent trophy finishes deep-linking into `/trophy-room?trophy=<id>` alongside the viewer's Rolling 1-Year Hall of Fame standing); enforced authentication and onboarding redirects on `/` in `proxy.ts` and added a `Home` link with `aria-current="page"` directly above `Events` in the flat Sidebar ([#494](https://github.com/nathanperkins/race-team-planner/issues/494) by [Nathan])
- **Explanatory tooltips on Pit Wall cards** - Added accessible keyboard-focusable `?` info triggers with `aria-describedby` tooltips to the **Your Schedule**, **Open Signups**, and **Latest Team Honors** (respecting configured `CLUB_NAME`) card headers, with right-edge alignment on wide 3-column layouts and WCAG `Escape` dismissal ([#514](https://github.com/nathanperkins/race-team-planner/issues/514) by [Nathan])

### Configuration & Branding

- **Configurable `CLUB_NAME` and white-labeled UI copy** - Added `getClubName()` / `normalizeClubName()` in `lib/config.ts` backed by an optional `CLUB_NAME` environment variable (wired into `.env.example`, Terraform `club_name` / Cloud Run env config, and Vitest/Playwright test env resets) and replaced hardcoded `"SRG"` strings across Pit Wall Home (`/`), Hall of Fame (`/hall-of-fame`), Trophy Room (`/trophy-room`, including Clubhouse plaques/artwork and preview mock data), Team Roster (`/roster`), My Registrations (`/users/[userId]/registrations`), and `CompletedEventsButton` so self-hosted deployments default to clean generic club/team copy when unset and render their custom club name when configured ([#502](https://github.com/nathanperkins/race-team-planner/issues/502) by [Nathan])

### Events

- **Pin upcoming events for visibility on Pit Wall and Events list** - Added `Event.pinnedAt` and `Event.pinNote` (`20261215050000_add_event_pinning`), admin-only `Pin` / `Pinned` dialog controls in Event Details and a **Pinned Events** overview on `/admin` (with optional 140-character Unicode notes, inline editing, and unpinning), a compact chronologically ordered **Pinned Events** strip above **Next Up** on Pit Wall (`/`), a filter-independent **Pinned Events** section above the weekly/sorted schedule on `/events` alongside subtle weekly `Pinned` badges, cross-page per-browser `localStorage` dismissal keyed by event ID, non-destructive completion auto-hide, automatic pin carryover when merging pinned manual events into unpinned synced targets, zero Discord side effects, and 13/13 executable Playwright BDD scenarios ([#521](https://github.com/nathanperkins/race-team-planner/issues/521) by [Nathan])
- **Car Class aliases and multi-class combining** - Added an optional `CarClass.alias` column (`20261215020000_add_car_class_alias`) and an Admin **Car Class Management** panel (`/admin`) with usage counts, search, unused-class toggle, inline alias editing, and `Combined (N classes)` badges; unified display, deduplication, filtering, and search across `/events`, Event Details, Registrations, Trophy Room, Pit Wall Home, ICS calendar exports, and Discord notifications so multiple iRacing classes sharing an alias combine seamlessly while preserving full original class names in hover tooltips (including non-nested overflow tooltips in `EventClassPills`) and automatically linking historical `RaceResult` rows to `CarClass` during results sync ([#15](https://github.com/nathanperkins/race-team-planner/issues/15) by [Nathan])
- **Dynamic `+N` overflow for event card car class pills** - Extracted `EventClassPills` with shared `ResizeObserver` and cached font-metrics measurement so `/events` cards display complete car class names instead of truncating short labels like `GTP` into `GT...`, expanded race times and metadata rows to span the full card width below the top badges, moved non-fitting classes cleanly into a `+N` badge with a tooltip listing all classes, and preserved ellipsis + tooltip fallback when a single class name exceeds the container width ([#501](https://github.com/nathanperkins/race-team-planner/issues/501) by [Nathan])

### Discord Notifications

- **Sort "New Events Discovered" Discord notifications by week with week separators** - Updated `buildNewEventEmbeds` in `lib/discord-utils.ts` to resolve each event's iRacing season/week via `getIracingSeasonInfo` from its earliest valid race time (falling back to `startTime`), sort events chronologically by week, earliest race time, and event name, display a `📅 **Week:**` line on detailed embeds (1–5 events), and group compact digests (>5 events) under bold week headers separated by blank lines with orphan-safe chunking (`(cont.)` headers) within Discord's 4,096-char description and 6,000-char total embed limits ([#500](https://github.com/nathanperkins/race-team-planner/issues/500) by [Nathan])

### Registrations & Sync

- **Auto-populate team strategy links via iRacePlan Public API v1** - Added a Zod-validated iRacePlan API v1 client (`lib/iraceplan-api.ts`) and deterministic matcher/sync service (`lib/services/iraceplan-sync-service.ts`) hooked into scheduled and manual syncs (with full error isolation, Secret Manager/Terraform `IRACEPLAN_API_KEY` support, separate `SyncSource.IRACEPLAN_CRON` / `SyncSource.IRACEPLAN_MANUAL` logs, and sustained cron failure/recovery alerting); populates unlinked upcoming team slots via `Event.iracingTrackId`/track, timeslot, team ID, and series disambiguation while strictly preserving manual links and preventing cross-event planning theft, refreshes existing Discord team threads with silent one-time strategy-link change messages (`added` / `updated` / `cleared`), adds an Admin Panel **Sync iRacePlan Links** button, sync status banner, and Event Details auto-sync callout, and provides a one-time historical backfill CLI (`scripts/backfill-iraceplan-links.ts`, `--dry-run` by default, filtering out empty post-race shells with zero Discord notifications) ([#417](https://github.com/nathanperkins/race-team-planner/issues/417) by [Nathan])
- **Sync and backfill `Event.iracingTrackId` from iRacing schedule data** - Added a nullable `Event.iracingTrackId` column (`20261215030000_add_event_iracing_track_id`), captured positive 32-bit `schedule.track.track_id` values during iRacing event sync (preserving existing values when omitted and clearing stale IDs when manual event tracks are edited), and added a safe `/data/track/get` backfill CLI (`scripts/backfill-event-track-ids.ts`, defaulting to `--dry-run` and synced events only with `--apply`, `--include-manual`, `--force`, active-vs-retired disambiguation, and embedded track-config matching) ([#518](https://github.com/nathanperkins/race-team-planner/issues/518) by [Nathan])
- **Remove deprecated `RegistrationOutcome.NO_TEAM_FORMED` PostgreSQL enum value** - Added an idempotent Maintenance Mode migration (`20261215010000_remove_no_team_formed_outcome`) that backfills any legacy `NO_TEAM_FORMED` registration rows to `DNS` and recreates the `RegistrationOutcome` enum without `NO_TEAM_FORMED` (scoped to `current_schema()`), and removed remaining legacy `NO_TEAM_FORMED` code paths, seed data, and test fixtures ([#447](https://github.com/nathanperkins/race-team-planner/issues/447) by [Nathan])

### Testing & CI

- **Set up Playwright BDD E2E test harness and CI job** - Added `@playwright/test` and `playwright-bdd` with `playwright.config.ts`, shared domain-level Gherkin step definitions (`e2e/steps/common.steps.ts`), a starter navigation smoke feature (`e2e/features/smoke.feature`), `npm run test:e2e` / `test:e2e:bddgen` / `test:e2e:ui` scripts, ignore/exclude rules for generated specs and reports, and a PostgreSQL 17-backed `e2e-tests` CI job in `.github/workflows/ci.yml` ([#493](https://github.com/nathanperkins/race-team-planner/issues/493) by [Nathan])

## Version 1.10.2 {#version-1.10.2}

**Released on <time datetime="2026-12-13">December 13, 2026</time>**

[3 issues completed][Milestone 23] by **[Nathan]**.

### Highlights

Version 1.10.2 adds a **Double Awards** filter to the Trophy Room for quickly spotting races that earned both a Podium Trophy and a Dentistry Award, fixes tooltips getting stuck open after clicking buttons (such as switching Trophy Room views or filters), and stabilizes the Trophy Room walkthrough spotlight test in CI.

### Trophy Room & Dentistry Awards

- **Filter Trophy Room by Double Awards (Podium + Dentistry in one event)** - Added a **Double Awards** option (`?type=double`) to the Trophy Room award type filter bar with an explanatory tooltip, preserving full compatibility with exclusive Award Tier filtering, Car Class, Search, **My Trophies**, timeframe selection, and all three showcase views (**Metallic Plaques**, **Heritage Wall**, and **Clubhouse Wall**) ([#482](https://github.com/nathanperkins/race-team-planner/issues/482) by [Nathan])

### UI & Accessibility

- **Fix tooltips getting stuck open after clicking buttons** - Scoped shared `Tooltip` hover visibility to `@media (hover: hover)`, replaced `:focus-within` with `:has(:focus-visible)` so pointer focus no longer pins tooltips open, added immediate dismissal on interactive clicks and `Escape` (resetting cleanly on hover/blur), and cleared `ClubhouseWallView` hover cards on award click, non-keyboard focus, or wall filter/layout changes ([#483](https://github.com/nathanperkins/race-team-planner/issues/483) by [Nathan])

### Testing & CI

- **Fix flaky `TrophyRoomTour` spotlight test assertion in CI** - Awaited the `requestAnimationFrame`-driven `data-tour-spotlight` attribute inside `waitFor` alongside `data-tour-active` (and asserted its cleanup on tour close) in `app/trophy-room/page.test.tsx` so CI no longer races ahead of the spotlight measurement frame ([#481](https://github.com/nathanperkins/race-team-planner/issues/481) by [Nathan])

## Version 1.10.1 {#version-1.10.1}

**Released on <time datetime="2026-12-13">December 13, 2026</time>**

[3 issues completed][Milestone 22] by **[Nathan]**.

### Highlights

Version 1.10.1 includes series-specific `⛽ Pit Rules` summaries in Discord event discussion threads alongside team threads, displays the team's **Clean Rate** on Trophy Room Marquee Special Event hero cards even for podium finishes without a Dentistry Award, and adds a CLI backfill script (`scripts/backfill-event-rulesets.ts`) to authoritatively populate `Event.sportingRuleset` on past synced iRacing events from historical `/data/series/seasons` quarters.

### Trophy Room & Dentistry Awards

- **Show Clean Rate on Marquee Special Event hero without a Dentistry Award** - Propagated race incident counts onto `TrophyDisplayItem` and added `computeIncidentsPerHour` (using the same 5-minute ceiling duration rounding as Dentistry Awards) so both **Metallic Plaques** and **Heritage Wall** Marquee Special Event hero cards display the team's `x/hr` Clean Rate (and total incidents on Heritage Wall) even when the race earned a Podium without a Dentistry Award ([#475](https://github.com/nathanperkins/race-team-planner/issues/475) by [Nathan])

### Discord & Notifications

- **Include series-specific Pit Rules in Discord event discussion threads** - Added the `⛽ Pit Rules` summary line to event discussion thread embeds (`buildTeamsAssignedEmbeds` / `createOrUpdateEventThread`) and forwarded `Event.sportingRuleset` through `refreshEventDiscussionThread` and `sendTeamsAssignmentNotificationWithData` so both main event threads and team threads stay in sync when created or refreshed ([#473](https://github.com/nathanperkins/race-team-planner/issues/473) by [Nathan])

### Registrations & Sync

- **Backfill `Event.sportingRuleset` on past synced iRacing events** - Added `fetchSeasonsSportingRulesets` (querying `/data/series/seasons` for active seasons and historical `?season_year=YYYY&season_quarter=Q` quarters) and a targeted CLI script (`scripts/backfill-event-rulesets.ts` supporting `--dry-run`, `--overwrite`, and `--pace-ms`) to authoritatively populate `IMSA`, `NEC`, `NONE`, and other iRacing rulesets on historical synced events with strict `seasonId` matching, same-year fallback for annual series, and zero Discord notifications ([#474](https://github.com/nathanperkins/race-team-planner/issues/474) by [Nathan])

## Version 1.10 {#version-1.10}

**Released on <time datetime="2026-12-13">December 13, 2026</time>**

[9 issues completed][Milestone 19] by **[Nathan]**.

### Highlights

Version 1.10 graduates and completely redesigns the **Trophy Room** and **Dentistry Awards** (`≤ 2x/hr` Gold, `≤ 3x/hr` Silver, `≤ 4x/hr` Bronze, race duration rounded up to the nearest 5 min) for all team members—introducing three customizable layouts (**Metallic Plaques**, **Heritage Wall**, and an eclectic 2D **Clubhouse Wall** scaled by synced iRacing split counts), per-view saved display preferences, clickable Quick Filter stats, a 4-step first-visit Guided Tour, and an interactive Award Inspect modal with driver profile links, Discord summary copying, and direct `?trophy=` deep links wired into Discord result notifications—adds **series-specific iRacing Sporting Rulesets** (synced from `season.car_ruleset` with interactive pit-stop & fuel-rate popovers in Event Details, `⛽ Pit Rules` in Discord team embeds, and full Admin/Importer/Merge support), introduces a bulk **CSV/JSON Custom Event Importer** with an AI prompt/template copier and interactive preview confirmation, adds an admin **Refresh Discord Threads** button on Event Details to update linked discussion and team threads in-place, simplifies My Registrations outcomes by collapsing **No Team Formed** into **Did Not Race**, speeds up Discord thread updates by storing main message IDs in PostgreSQL, and expands automated GitHub security scanning with CodeQL, Dependency Review, and Trivy SARIF/IaC analysis.

### Trophy Room & Dentistry Awards

- **Redesign Trophy Room with Metallic Plaques, Heritage Wall & 2D Clubhouse Wall** - Rebuilt `/trophy-room` around three selectable layouts organized by season (**Metallic Plaques** default, compact **Heritage Wall**, and weathered 2D **Clubhouse Wall** with event-size-scaled realistic trophies, plaques, and hover info cards), added synced `RaceResult.splitCount` (plus a targeted `--backfill-splits` CLI mode) to scale awards accurately across all iRacing splits, paired dual Podium + Dentistry races so tier filtering keeps companion awards together, rounded race duration up to the nearest 5 minutes with inclusive `≤ 2x / 3x / 4x/hr` Dentistry cutoffs, added collapsible per-view **View Options** saved in browser storage with **Reset to defaults** (plus admin-only Trophy Workshop and Sample Data preview tools), added clickable Quick Filter summary stats, an interactive Award Inspect modal with direct `?trophy=` deep links (wired into Discord notifications and Copy Discord Summary), linked driver profiles, invalid deep-link recovery, mobile auto-nameplates, and a 4-step first-visit **Quick Tour** ([#448](https://github.com/nathanperkins/race-team-planner/issues/448) by [Nathan])
- **Graduate Trophy Room (Podiums) to all members** - Opened `/trophy-room` and its Sidebar navigation link below **Hall of Fame** to all authenticated onboarded members (removing the admin-only preview gate and sidebar badge), and enabled the **View Trophy Room** link button on post-race Discord podium notifications ([#413](https://github.com/nathanperkins/race-team-planner/issues/413) by [Nathan])
- **Lock Dentistry Awards cutoffs (`2x` / `3x` / `4x`) and graduate to all members** - Finalized clean-driving Dentistry Award tiers (`Gold ≤ 2x/hr`, `Silver ≤ 3x/hr`, `Bronze ≤ 4x/hr`, duration rounded up to 5 min), enabled Dentistry Awards with cutoff tooltips and footer explanations across Trophy Room, Event Details race result cards, and the Admin Result Import modal as well as public Discord race result embeds & **View Trophy Room** buttons, and replaced the temporary admin preview controls with a clean empty-state placeholder under `/admin#feature-previews` ([#385](https://github.com/nathanperkins/race-team-planner/issues/385) by [Nathan])

### Events & Team Planning

- **Series-specific iRacing sporting rulesets (fuel rate & pit stop rules)** - Added `Event.sportingRuleset` synced automatically from iRacing `/data/series/seasons` (`car_ruleset`, storing `'NONE'` for confirmed Global/Default and `null` for unsynced legacy events) with a registry of all 11 official iRacing rulesets (`NONE`, `IMSA`, `NEC`, `DTM`, `WSC2017`, `ROOKIE`, `INDY`, `PMNA`, `NOTC`, `NOABS`, `NOABSTC`), an interactive click/hover popover in Event Details showing tires-while-fueling order, fuel rate, notes, and a direct link to the official iRacing regulations guide, concise `⛽ Pit Rules` summaries in Discord team thread embeds, and full support across Admin Add/Edit Custom Event, Bulk CSV/JSON Import, and Merge Event summary previews & carryover ([#374](https://github.com/nathanperkins/race-team-planner/issues/374) by [Nathan])

### Admin & Event Management

- **Bulk custom event importer (CSV & JSON) with AI prompt helper & preview** - Added an **Import Events** workflow in Admin Panel **Event Management** supporting pasted or uploaded `.json`/`.csv` payloads (including single or bulk events up to 50 at a time and automatic Markdown code-fence unwrapping), a one-click **Copy AI Prompt & Template** button (populated with live synced car class short names) and downloadable `.json`/`.csv` templates, an interactive preview and confirmation step displaying matched synced vs. new car classes, local + UTC timeslots, duplicate-name warnings, and per-row validation errors, and an atomic server action creating all confirmed events and timeslots in one transaction ([#43](https://github.com/nathanperkins/race-team-planner/issues/43) by [Nathan])

### Registrations & Sync

- **Collapse "No Team Formed" into "Did Not Race"** - Simplified finalized registration outcomes to four states (`Verified Result`, `Solo Race`, `No SRG Teammate`, `Did Not Race`) plus `Pending Sync`: race results sync and zero-API reconciliation now write `DNS` instead of `NO_TEAM_FORMED`, and **My Registrations** simplifies the Outcome filter label to **Did Not Race** while rendering any legacy `NO_TEAM_FORMED` rows uniformly as **Did Not Race** ([#445](https://github.com/nathanperkins/race-team-planner/issues/445) by [Nathan])

### Discord & Notifications

- **Admin button on Event Details to refresh all linked Discord threads** - Added an admin-only **Refresh Discord Threads** button in Event Details (shown whenever an event has a linked discussion thread or any linked team thread) backed by a verified-admin server action that updates all linked threads strictly in-place with the latest formatting and pit rules—without creating duplicate threads or pinging drivers—with per-thread error isolation, bounded concurrency, and clear accessible status/partial-failure feedback ([#461](https://github.com/nathanperkins/race-team-planner/issues/461) by [Nathan])
- **Store Discord main thread message IDs in the database** - Added nullable `discordMainMessageId` columns on `Event` and `RaceTeam` so steady-state event and team thread updates `PATCH` the bot's main message directly without searching threads via `findBotMessageInThread`, while keeping automatic fallback discovery on `null` or `404` (`10008 Unknown Message`), fast thread replacement on `10003 Unknown Channel`, and clean message-ID reconciliation across event merges and registration drops ([#435](https://github.com/nathanperkins/race-team-planner/issues/435) by [Nathan])

### Security & CI

- **Expand automated GitHub code analysis & security scanning** - Added PR-diff-only Dependency Review (`high`+ across `runtime`, `development`, and `unknown` scopes) in CI, and moved out-of-band scans—SHA-pinned CodeQL (`javascript-typescript` & `actions`, `security-extended`), Trivy container vulnerability scans + SARIF uploads, and Trivy IaC/Dockerfile config scans—to off-PR workflows (`push` to `main`/`v*.*` and weekly schedules) so unrelated PRs are never blocked by overnight CVEs or upstream rule updates ([#449](https://github.com/nathanperkins/race-team-planner/issues/449) by [Nathan])

## Version 1.9.1 {#version-1.9.1}

**Released on <time datetime="2026-12-08">December 8, 2026</time>**

[2 issues completed][Milestone 20] by **[Nathan]**.

### Highlights

Version 1.9.1 fixes solo race classification in team-enabled iRacing endurance series that allow single-driver entries (such as Production Endurance Challenge, GT Endurance, and Nürburgring Endurance Championship) so they display cleanly as **Solo Race** rather than **No SRG Teammate**, renames `ParticipationQualification.SOLO_EVENT` to `SOLO_ENTRY` across the database and app, automatically reclassifies existing stored rows during zero-API reconciliation, and adds an upper `--until` date bound and `--include-complete` re-check flag to the historical race results backfill CLI.

### Race Results & Sync

- **Classify 1-driver solo runs in team-enabled series as Solo Race (`SOLO_ENTRY`)** - Renamed `ParticipationQualification.SOLO_EVENT` to `SOLO_ENTRY` (via PostgreSQL enum migration), updated `evaluateParticipationQualification` in `lib/services/results-sync-service.ts` so single-driver entries in team-enabled iRacing series classify as `SOLO_ENTRY` (**Solo Race**) instead of `INSUFFICIENT_SRG_DRIVERS` (**No SRG Teammate**), preserved synced SRG team names on 1-driver SRG team entries in My Registrations, and added `resultsReclassified` reporting to zero-API `--reconcile-existing` runs so historical 1-driver entries update automatically without iRacing API calls ([#438](https://github.com/nathanperkins/race-team-planner/issues/438) by [Nathan])
- **Add `--until` date bound and `--include-complete` to backfill CLI** - Added `--until=YYYY-MM-DD` (inclusive end-of-day UTC, capped at `now`, validating `--since <= --until`) to both `BACKFILL` sync and zero-API `--reconcile-existing` reconciliation, plus `--include-complete` to re-check already-`COMPLETE` races for unlinked or solo entries without ever downgrading `COMPLETE` status to `EXHAUSTED` ([#439](https://github.com/nathanperkins/race-team-planner/issues/439) by [Nathan])

## Version 1.9 {#version-1.9}

**Released on <time datetime="2026-12-08">December 8, 2026</time>**

[7 issues completed][Milestone 15] by **[Nathan]**.

### Highlights

Version 1.9 unveils **Hall of Fame** for all team members (one of the secret upcoming features teased in v1.8, with more still cooking in early preview!), expands race results ingestion to store all official SRG team runs and registered-user races (including solo and non-qualifying runs) with automatic SRG participation qualification, finalized registration outcomes, and zero-API retroactive qualification, upgrades **My Registrations** and **Roster** with URL-synced timeframe/outcome filters, neutral outcome badges, and backup timeslot collapsing, moves **Verified Race Results** front-and-center in Event Details, refines the Merge Manual Event dropdown to default to a ±3-day window with an unrestricted **Show all events** toggle, and expands development seed fixtures and real-PostgreSQL integration suites across every 1.9 workflow.

### Registrations & Roster

- **Outcome filtering, neutral badges, and backup slot collapsing on My Registrations & Roster** - Upgraded `/users/[userId]/registrations` to default to **Upcoming & Recent** (showing upcoming races plus the last 7 days of completed races alongside timeframe tabs, URL-synced outcome/search/car-class/team filters, neutral slate outcome badges for `Solo Race` / `No SRG Teammate` / `No Team Formed` / `Did Not Race` / `Pending Sync` with subsession links, and automatic collapsing of unused backup timeslots on events where you raced), and clarified verified SRG participation vs. non-qualifying runs on `/roster` ([#407](https://github.com/nathanperkins/race-team-planner/issues/407) by [Nathan])

### Hall of Fame

- **Launch Hall of Fame for all members** - Opened `/hall-of-fame` and its Sidebar entry to all authenticated onboarded members and restored the direct **Hall of Fame** link on completed My Registrations views, featuring Rolling/All-Time/Year/iRacing Season timeframe filters, top-3 podium spotlight cards, a **Your standing** summary callout with current-driver highlight, tie sorting by most recent race time then Safety Rating, and 12-row pagination with a **Show more** toggle ([#384](https://github.com/nathanperkins/race-team-planner/issues/384) by [Nathan])

### Race Results & Sync

- **Store all SRG & registered-user race results with participation qualification and registration outcomes** - Added two-pass iRacing results discovery (`team_id` sweep with a DB-persisted 4-hour `RESULTS_SWEEP` cadence plus registered-user `cust_id` search with manual-event track/duration/time-window guards and positive `custId` solo storage), `ParticipationQualification` (`QUALIFIED`, `SOLO_EVENT`, `INSUFFICIENT_SRG_DRIVERS` requiring ≥ 2 distinct SRG members on non-placeholder teams), zero-API retroactive re-qualification when users link customer IDs or drivers join SRG teams, finalized `Registration.resultOutcome` states (`VERIFIED`, `SOLO_RACE`, `NO_SRG_TEAMMATE`, `NO_TEAM_FORMED`, `DNS`), explicit `Team.isManualPlaceholder` tracking across sync and Team Management, and strict `countsForParticipation` filtering across all read views and Discord post-race alerts ([#406](https://github.com/nathanperkins/race-team-planner/issues/406) by [Nathan])

### Events

- **Results-first Event Details layout** - Updated `EventDetailModal` so completed events with **Verified Race Results** (every race ended and at least one result) keep the results showcase prominently at the top and collapse pre-race registrations and team timeslots behind an accessible one-click **Pre-Race Registrations & Teams** summary toggle showing deduplicated registered driver and timeslot counts, while upcoming, in-progress, and no-results events continue showing registrations expanded ([#408](https://github.com/nathanperkins/race-team-planner/issues/408) by [Nathan])

### Admin & Event Management

- **Filter Merge Event target dropdown to ±3 days by default** - Updated `getMergeTargetEvents` and `MergeEventModal` to filter target synced events by `[startTime, endTime]` overlap within ±3 days of the manual event by default, added an informative empty-state callout with a quick **Show all synced events** action when no synced events fall inside the default window, and replaced **Include past events** with **Show all events** (lifting the 50-event limit to a 500-event safety cap while preserving closest-first proximity sorting) ([#410](https://github.com/nathanperkins/race-team-planner/issues/410) by [Nathan])

### Developer Experience & Testing

- **Milestone 1.9 dev database mock seed & PostgreSQL integration tests** - Expanded `prisma/seed.ts` to idempotently seed all 5 `RegistrationOutcome` states plus `Pending Sync`, `SOLO_EVENT` & `INSUFFICIENT_SRG_DRIVERS` non-qualifying `RaceResult` rows, a 2-slot backup collapse scenario, empty official vs. manual placeholder teams, and ±3-day vs. out-of-window merge candidates, and added/expanded real-PostgreSQL integration suites covering idempotent seeding, Hall of Fame isolation, Merge Event windowing, and My Registrations/Roster parity ([#419](https://github.com/nathanperkins/race-team-planner/issues/419) by [Nathan])

## Version 1.8.2 {#version-1.8.2}

**Released on <time datetime="2026-12-07">December 7, 2026</time>**

[1 issue completed][Milestone 18] by **[Nathan]**.

### Highlights

Version 1.8.2 fixes missing official iRacing special events during automated sync by matching all team-enabled iRacing seasons directly instead of filtering season names through a fragile keyword allowlist.

### Performance, Operations & Sync

- **Sync all team-enabled iRacing seasons** - Removed the hardcoded `SPECIAL_KEYWORDS` substring filter from `transformSeasonsToEvents` in `lib/iracing.ts` so every team-enabled official iRacing season (`driver_changes` or `max_team_drivers > 1`) syncs reliably regardless of naming format (such as `2026 12 Hours of Sebring`, `2026 Nurburgring 24 Hours`, `2027 24 Hours of Daytona`, `24 Hours of Spa`, and `6 Hours of the Glen`) while continuing to exclude solo-only events ([#411](https://github.com/nathanperkins/race-team-planner/issues/411) by [Nathan])

## Version 1.8.1 {#version-1.8.1}

**Released on <time datetime="2026-12-07">December 7, 2026</time>**

[3 issues completed][Milestone 17] by **[Nathan]**.

### Highlights

Version 1.8.1 renames remaining Discord notification **Join Event** buttons, embed links, and **"How to Sign Up"** instructions to **View Event** so drivers aren't misled into expecting one-click registration, adds bounded exponential backoff retries for transient iRacing API errors (`429`, `502`, `503`, `504`, and network/timeout failures), preserves linked `RaceResult` records and automatically syncs past iRacing race results when merging manual events into synced events, and adds real-time progress logging to the historical race results backfill CLI.

### Discord Notifications

- **Rename "Join Event" notification buttons to "View Event"** - Renamed remaining Discord notification **Join Event** link buttons, fallback embed links (`🔗 View Event`), and **"How to Sign Up"** step 1 instructions to **View Event** across registration notifications, event discussion threads, and new event discovery alerts for clarity and consistency with race results notifications ([#403](https://github.com/nathanperkins/race-team-planner/issues/403) by [Nathan])

### Performance, Operations & Sync

- **Preserve & sync iRacing race results when merging manual events** - Re-parented any `RaceResult` rows linked to a merged manual event or its timeslots onto the target synced event and mapped timeslots inside the merge transaction (preventing `onDelete: SetNull` detachment), added targeted `eventId` filtering to `runRaceResultsSync`, and triggered a best-effort, non-blocking `BACKFILL` race results sync post-merge whenever the target synced event has past races — ensuring merged historical events pick up verified iRacing results without sending Discord notification spam ([#405](https://github.com/nathanperkins/race-team-planner/issues/405) by [Nathan])
- **Retry transient iRacing API errors with exponential backoff** - Added bounded `p-retry` exponential backoff with safely capped `Retry-After` handling for transient `429`, `502`, `503`, `504`, and network/timeout errors across iRacing Data API and S3 link/chunk fetches in `lib/iracing.ts`, while failing fast on non-retryable client errors (`400`, `401`, `403`, `404`) ([#397](https://github.com/nathanperkins/race-team-planner/issues/397) by [Nathan])
- **Real-time progress logging for race results backfill** - Added real-time `info`-level progress logging for `BACKFILL` runs (`scripts/backfill-race-results.ts` and `lib/services/results-sync-service.ts`), reporting candidate race and event counts (including zero-race no-ops), per-race iRacing search and candidate split counts, periodic split-scanning progress (every 5 splits or 10 seconds, plus race scan completion), and immediate per-match result logging without duplicating matches at the end — keeping automated `AUTO_SYNC` cron log volume unchanged (by [Nathan])

## Version 1.8 {#version-1.8}

**Released on <time datetime="2026-12-06">December 6, 2026</time>**

[23 issues completed][Milestone 10] by **[Nathan]**.

### Highlights

Version 1.8 launches automated post-race iRacing results syncing — publishing verified team finishes and **Podium Trophies** directly in Event Details, completed registrations, and the main Discord notifications channel alongside an Admin **Import Race Result** tool for hosted, league, and historical subsessions — introduces **`iraceplan.com`** strategy link integration synced to team Discord threads on top of a new per-race **`RaceTeam`** model, adds self-serve iRacing team membership syncing with required-team onboarding guidance, restores **Upcoming Events** sorting, adds non-blocking **overlapping race registration warnings**, adds concise **"How to Sign Up"** instructions to new registration Discord notifications, and significantly speeds up automated iRacing syncs. We've also quietly laid the groundwork for a few **secret upcoming features** currently in early admin preview — stay tuned, because they'll be unveiled to everyone in a future release!

### Onboarding & Team Management

- **iRacePlan strategy link integration** - Added an admin-only `iraceplan.com` strategy link on each race's team cards with read-only `iRacePlan ↗` links for all members, plus automatic syncing of a `📋 Strategy Plan` field and `Open iRacePlan` button to each team's Discord thread ([#16](https://github.com/nathanperkins/race-team-planner/issues/16) by [Nathan])
- **Per-race team slots (`RaceTeam`)** - Upgraded team assignments to a canonical per-race team slot model supporting persisted empty team slots in Team Picker and cleaner car-class tracking per team ([#118](https://github.com/nathanperkins/race-team-planner/issues/118) by [Nathan])
- **Self-serve iRacing team sync & required-team onboarding** - Added a required-for-onboarding team setting in Admin Team Management, an inline post-Customer-ID onboarding step guiding new drivers to check pending invites on iRacing **My Teams** or copy a ready-to-paste Discord invite request, a persistent top banner until required teams are joined, and a one-click **Sync Teams** button on `/profile` ([#349](https://github.com/nathanperkins/race-team-planner/issues/349) by [Nathan])

### Events

- **Upcoming events sorting** - Restored and rebuilt sorting on the Upcoming Events page with **Date (Soonest)** (grouped by week), **Most Registrations**, **Name (A–Z)**, and **Duration (Longest)** (cross-week view with season/week badges), preserving active filters and URL parameters ([#19](https://github.com/nathanperkins/race-team-planner/issues/19) by [Nathan])
- **Overlapping race registration warnings** - Added non-blocking schedule overlap detection and warning banners/confirmations when registering for or viewing upcoming race timeslots that overlap an existing registration, listing conflicting events in your local timezone while still allowing intentional signups ([#224](https://github.com/nathanperkins/race-team-planner/issues/224) by [Nathan])

### Race Results

- **Automated post-race iRacing results & Podium publishing** - Automatically syncs finished iRacing team race results every 30 minutes, publishes verified results (Split SOF, class/overall finish, Podium Trophy badges, driver roster, and official iRacing result links) in Event Details, celebrates new finishes and podiums in the main Discord notifications channel, and retroactively links teammates once they save their iRacing Customer ID ([#48](https://github.com/nathanperkins/race-team-planner/issues/48), [#339](https://github.com/nathanperkins/race-team-planner/issues/339), [#340](https://github.com/nathanperkins/race-team-planner/issues/340), [#341](https://github.com/nathanperkins/race-team-planner/issues/341) by [Nathan])
- **Verified Completed Races** - Merged verified iRacing team race results (with official result links and team-swap badges) alongside registration history on `/users/[userId]/registrations?filter=completed` and reflected verified finishes in Team Roster completed counts ([#343](https://github.com/nathanperkins/race-team-planner/issues/343) by [Nathan])
- **Admin tool — Import iRacing race results by Subsession ID** - Added an Admin Panel **Import Race Result** tool allowing admins to preview and import any iRacing team race by Subsession ID for hosted, league, or historical races not covered by automated sync ([#342](https://github.com/nathanperkins/race-team-planner/issues/342) by [Nathan])

### Discord Notifications

- **"How to Sign Up" in new registration notifications** - Added concise step-by-step signup instructions, a direct event link, and an optional User Guide link to new race registration notifications in the main Discord channel ([#47](https://github.com/nathanperkins/race-team-planner/issues/47) by [Nathan])

### Performance & Sync

- **Faster automated iRacing syncs** - Sped up global iRacing syncs with bounded concurrency, batched database lookups, skip-unchanged diffing across events, races, car classes, driver stats, and team rosters, and per-phase timing telemetry ([#228](https://github.com/nathanperkins/race-team-planner/issues/228) by [Nathan])

### Coming Soon

- **Secret upcoming features in early preview** - Shhh... we've tucked away a few brand-new community features behind an internal admin preview while we test and fine-tune them. Expect an exciting reveal in a future release!

## Version 1.7.5 {#version-1.7.5}

**Released on <time datetime="2026-12-06">December 6, 2026</time>**

[1 issue completed][Milestone 16] by **[Nathan]**.

### Highlights

Version 1.7.5 backports admin-activated **Maintenance Mode** to the `v1.7` release line so production can enter Maintenance Mode (locking out all non-activating users and pausing scheduled cron jobs) prior to taking a backup, running database migrations, deploying `v1.8.0`, and verifying live changes.

### Performance, Operations & Sync

- **Admin-activated Maintenance Mode** - Backported database-backed Maintenance Mode in `/admin#maintenance` allowing an admin to lock out all other users (including other admins), pause scheduled cron jobs, and display a dedicated `/maintenance` screen and persistent activating-admin banner showing who activated maintenance, start time, live elapsed duration, expected duration/ETA, and optional status note — with emergency SQL and `MAINTENANCE_BYPASS=true` escape hatches ([#393](https://github.com/nathanperkins/race-team-planner/issues/393), backport of [#376](https://github.com/nathanperkins/race-team-planner/issues/376) by [Nathan])

## Version 1.7.4 {#version-1.7.4}

**Released on <time datetime="2026-12-04">December 4, 2026</time>**

[1 issue completed][Milestone 14] by **[Nathan]**.

### Highlights

Version 1.7.4 fixes false "not a member of teams" warnings in the Team Picker and Event Detail modal before saving by preserving `iracingCustomerId` on newly added and staged drivers and skipping iRacing roster warnings for manual drivers consistently.

### Events & Team Picker

- **Fix: False "not a member of teams" warnings in Pick Teams before saving** - Preserved `iracingCustomerId` across `/api/drivers/[id]`, `adminRegisterDriver`, and staged Pick Teams registrations, and skipped iRacing roster warnings for manual drivers consistently so drivers on synced iRacing teams no longer display false warnings until saved ([#331](https://github.com/nathanperkins/race-team-planner/issues/331) by [Nathan])

## Version 1.7.3 {#version-1.7.3}

**Released on <time datetime="2026-12-03">December 3, 2026</time>**

[5 issues completed][Milestone 13] by **[Nathan]**.

### Highlights

Version 1.7.3 streamlines multi-class admin driver registration and team picking with a two-step driver → car class picker in **+ Add Driver**, immediate cross-class drag-and-drop onto **Unassigned** class buckets with an on-demand **+ Add Unassigned Class** picker, and direct **Register Driver** actions inside each unassigned car class tile.

### Events & Team Picker

- **Select car class in admin Add Driver dropdown** - Added a two-step driver → car class picker inside the admin **+ Add Driver** dropdown on multi-class events (with scrollable/searchable class filtering for events with many classes) so admins can register drivers directly into any car class instead of defaulting to the first class ([#323](https://github.com/nathanperkins/race-team-planner/issues/323) by [Nathan])
- **Fix: Dragging drivers between car classes in Pick Teams** - Fixed dropping drivers onto `Unassigned - <Class>` tiles so their car class updates immediately (along with per-tile drag-over highlights and honoring empty-team class overrides), and added a **+ Add Unassigned Class** picker tile to reveal empty class buckets on demand without cluttering multi-class events ([#35](https://github.com/nathanperkins/race-team-planner/issues/35), [#324](https://github.com/nathanperkins/race-team-planner/issues/324) by [Nathan])
- **Register drivers directly into Unassigned car classes in Pick Teams** - Added a **Register Driver** button directly inside each `Unassigned - <Class>` tile in Pick Teams (1-click into that tile's class) and enabled the two-step driver → car class picker on empty team tiles whose car class has not been set yet ([#36](https://github.com/nathanperkins/race-team-planner/issues/36), [#325](https://github.com/nathanperkins/race-team-planner/issues/325) by [Nathan])

## Version 1.7.2 {#version-1.7.2}

**Released on <time datetime="2026-12-03">December 3, 2026</time>**

[1 issue completed][Milestone 12] by **[Nathan]**.

### Highlights

Version 1.7.2 fixes modal and scrollable table clipping on custom dropdown menus by rendering all modal and table dropdowns in a viewport-aware document portal.

### UI & Bug Fixes

- **Fix: Prevent modals and scrollable tables from clipping dropdown menus** - Rendered custom dropdown menus (`QuickRegistration`, `EditableCarClass`, `AdminDriverSearch`, `AddToCalendarButton`, `CarClassSelector`, and `EditableRaceTime`) in a fixed-position document portal (`PortalDropdown`) with viewport-aware positioning so menus are never cut off by modal or table boundaries ([#320](https://github.com/nathanperkins/race-team-planner/issues/320) by [Nathan])

## Version 1.7.1 {#version-1.7.1}

**Released on <time datetime="2026-12-03">December 3, 2026</time>**

[4 issues completed][Milestone 11] by **[Nathan]**.

### Highlights

Version 1.7.1 enhances the Merge into Synced Event workflow with interactive Discord thread selection and silent redirect/archiving of superseded threads, and fixes local Docker builds with Prisma 7 by excluding `lib/generated/prisma` from `.dockerignore`.

### Discord & Event Management

- **Choose kept Discord threads when merging manual events** - Added a dedicated **Choose Discord Threads** wizard step in the Merge into Synced Event modal with clickable Discord thread links, manual-first defaults for colliding event and team threads, silent redirect notices with archive & lock on unselected threads, and silent cross-links in kept threads pointing to archived history ([#308](https://github.com/nathanperkins/race-team-planner/issues/308) by [Nathan])

### Infrastructure & Maintenance

- **Fix: Ignore `lib/generated/prisma` in `.dockerignore`** - Excluded the gitignored local Prisma 7 generated client directory from the Docker build context so `COPY . .` in `Dockerfile` can never overwrite Docker's freshly generated Prisma Client with a stale host copy ([Nathan])

## Version 1.7 {#version-1.7}

**Released on <time datetime="2026-12-03">December 3, 2026</time>**

[16 issues completed][Milestone 8] by **[Nathan]**.

### Highlights

Version 1.7 streamlines special event management with a synced car class selector and non-destructive merging of manual placeholder events into official iRacing events, moves Discord threads to the event level with automatic new-event discovery notifications and zero-cost consecutive sync failure alerting, and delivers UI polish across the events list, actual series week numbers on event details, standardized accessible tooltips, clickable roster Completed links, and versioned production release tag enforcement.

### Events & Team Picker

- **Fix: "All drivers registered" disabled button state** - Kept the "Add Driver" button rendered in a greyed-out disabled state with an accessible tooltip explaining that all drivers are already registered instead of replacing it with plain italic text ([#282](https://github.com/nathanperkins/race-team-planner/issues/282) by [Nathan])
- **Clickable roster "Completed" button & registrations filter** - Made the "Completed" pill on roster cards navigate directly to the driver's completed registrations (`?filter=completed`), linked "Upcoming" to `?filter=upcoming`, added a two-tier hover highlight on both pills with a non-interactive card body, and added `completed` / `upcoming` database query filtering to the registrations page ([#141](https://github.com/nathanperkins/race-team-planner/issues/141) by [Nathan])
- **Standardized tooltip component** - Consolidated all custom CSS/pseudo-element tooltips (`.instant-tooltip`, `data-tooltip`, and per-component locked/disabled tooltip bubbles) onto a single accessible shared `Tooltip` component with consistent styling, arrow placement, and keyboard focus support ([#59](https://github.com/nathanperkins/race-team-planner/issues/59) by [Nathan])
- **Fix: Actual iRacing series week numbers on event details** - Stored the 1-based iRacing series `raceWeekNum` on synced events (with automatic backfill for existing synced events) and displayed it in the event detail modal while preserving calendar week numbers on the events list view ([#40](https://github.com/nathanperkins/race-team-planner/issues/40) by [Nathan])
- **Disable empty filter dropdowns on events list** - Disabled the Car Class and Racers filter dropdowns in the events filter bar when no options are available, with explanatory tooltips ([#223](https://github.com/nathanperkins/race-team-planner/issues/223) by [Nathan])
- **Car class overflow indicator & hover tooltip on events list** - Added a `+N` overflow badge and hover tooltip displaying the full list of car classes whenever an event has more than 3 classes on `/events` ([#222](https://github.com/nathanperkins/race-team-planner/issues/222) by [Nathan])

### Events & Admin

- **Synced car class selector for custom events** - Replaced the plain-text car classes field in custom event create/edit modals with a searchable multi-select chip combobox backed by synced iRacing car classes (with custom fallback entry) so manual special events automatically match official iRacing classes ([#284](https://github.com/nathanperkins/race-team-planner/issues/284) by [Nathan])
- **Merge manual events into synced iRacing events** - Admins can now merge manual custom placeholder events into official synced iRacing events from either the event modal or the admin panel, mapping timeslots and car classes with non-destructive duplicate driver merging, race-scoped Discord thread carry-over and refresh, and automatic cleanup of orphaned custom car classes ([#285](https://github.com/nathanperkins/race-team-planner/issues/285) by [Nathan])

### Discord Notifications

- **Event-level Discord thread storage** - Moved `discordTeamsThreadId` and `discordTeamThreads` from `Race` to `Event` (scoping per-timeslot team thread mappings by race ID) with an automatic data migration, eliminating cross-race thread mirroring hacks ([#117](https://github.com/nathanperkins/race-team-planner/issues/117) by [Nathan])
- **Removed main-channel "Teams Assigned" notifications** - Stopped posting redundant "Teams Assigned" messages to the main notifications channel while preserving event discussion threads, team threads, and roster change thread updates ([#148](https://github.com/nathanperkins/race-team-planner/issues/148) by [Nathan])
- **New iRacing event discovery notifications** - Automatically posts silent Discord notifications when newly scheduled upcoming iRacing special events are discovered during sync, using detailed embeds for 1–5 events and compact digests for larger season rollouts while suppressing initial database bootstrap spam ([#225](https://github.com/nathanperkins/race-team-planner/issues/225) by [Nathan])

### Infrastructure & Maintenance

- **App version display & prod release tag guard** - Displayed the current app version (`vX.Y.Z` from `package.json`) in the login and sidebar copyright footers and updated `scripts/deploy.sh` to require `HEAD` to be tagged with a matching annotated `vX.Y.Z` git tag before deploying to production ([#89](https://github.com/nathanperkins/race-team-planner/issues/89) by [Nathan])
- **Notification & team picker simplification** - Removed unused legacy `TeamPickerModal`, `batchAssignTeams`, and dead Discord notification helpers, consolidated event discussion thread rebuild logic into `team-notification-service.ts`, and replaced redundant dynamic imports with static imports ([#188](https://github.com/nathanperkins/race-team-planner/issues/188) by [Nathan])
- **Zero-cost consecutive sync failure alerting** - Detects consecutive scheduled iRacing cron sync failures with stateless exponential backoff (logging transient 1–2 blips at `warn`), escalates to structured `ConsecutiveSyncFailureError` error logs for GCP Cloud Error Reporting Error Groups (\$0, independent of Discord), and logs recovery when the streak clears ([#226](https://github.com/nathanperkins/race-team-planner/issues/226) by [Nathan])
- **Admin registration & notification cleanup** - Removed redundant no-op `registration.update({ teamId: null })` round-trips from `adminRegisterDriver` and documented the intentional fire-and-forget contract on `postRosterChangeNotifications` ([#229](https://github.com/nathanperkins/race-team-planner/issues/229), [#230](https://github.com/nathanperkins/race-team-planner/issues/230) by [Nathan])

## Version 1.6.2 {#version-1.6.2}

**Released on <time datetime="2026-12-02">December 2, 2026</time>**

[2 issues completed][Milestone 9] by **[Nathan]**.

### Highlights

Version 1.6.2 fixes Cloud Trace OTLP gRPC trace exports in Next.js standalone builds, completes a comprehensive application, API, supply-chain, and Cloud Scheduler OIDC hardening pass, and accelerates local development and CI with parallel jobs, Trivy image scanning, Terraform validation, and split Vitest projects.

### Infrastructure & Maintenance

- **Fix: Cloud Trace OTLP gRPC export in standalone builds** - Added `@grpc/grpc-js`, `@opentelemetry/exporter-trace-otlp-grpc`, and `@opentelemetry/otlp-grpc-exporter-base` to `serverExternalPackages` in `next.config.ts` so Next.js standalone builds include the complete `@grpc/grpc-js` package for Cloud Run trace export ([#266](https://github.com/nathanperkins/race-team-planner/issues/266) by [Nathan])
- **Faster parallel CI & Docker builds** - Split CI into concurrent `format`, `lint`, `unit-tests`, `build`, `integration-tests`, and matrix `docker-build` (`app`, `migrate`, `dbtools`) jobs, scoped Next.js and Docker BuildKit cache writes to `main` (staying well within GitHub's 10 GB cache cap while giving PRs warm reads), added BuildKit cache mounts and earlier Prisma generation in Dockerfiles, and trimmed `.dockerignore` ([Nathan])
- **Authentication & admin authorization hardening** - Tightened session update handling, session lifetime, provider sign-in checks, and live database-backed admin role verification across admin routes and actions ([#267](https://github.com/nathanperkins/race-team-planner/issues/267) by [Nathan])
- **Input validation, route & rendering hardening** - Added stricter validation for profile Customer IDs, dynamic route redirects, custom event forms, and race/team assignment actions, sanitized rendered changelog HTML with `rehype-sanitize`, and trimmed unused user fields from roster/team queries ([#267](https://github.com/nathanperkins/race-team-planner/issues/267) by [Nathan])
- **API, sync & logging resilience** - Added short-lived TTL caching and request deduplication to `/api/health`, coalesced overlapping iRacing sync runs, added HTTPS host allowlisting and timeouts to iRacing API fetches, added Pino log redaction, and tightened external link scheme validation ([#267](https://github.com/nathanperkins/race-team-planner/issues/267) by [Nathan])
- **Supply chain, CI scanning & infrastructure safeguards** - Pinned GitHub Actions to commit SHAs and Docker base images to digests, added free Trivy container vulnerability scanning to CI, enabled production `deletion_protection` on Cloud Run services and jobs in Terraform, bound local `docker-compose.yml` ports to `127.0.0.1`, updated `cross-spawn` via `npm audit fix`, and tightened deployment script validation and ignore rules ([#267](https://github.com/nathanperkins/race-team-planner/issues/267) by [Nathan])
- **Terraform CI validation & formatting checks** - Added a parallel `terraform` job to CI running `terraform fmt -check`, `init -backend=false`, and `validate`, and integrated optional `terraform fmt` checks into `npm run format` and the pre-commit hook ([Nathan])
- **Follow-up resilience & input polish** - Bounded event page query filters, redacted unexpected internal errors in server actions via `UserFacingError`, added request timeouts to outbound Discord API calls, normalized CR/LF escaping in ICS calendar exports, and tightened `.env` parsing in `scripts/trigger-weekly-notification.sh` ([Nathan])
- **Developer experience & CI optimizations** - Split Vitest into `node` and `jsdom` projects with `.mts` configs and disabled `pino-pretty` transport in tests, added Docker Compose PostgreSQL healthchecks (`db:test` now waits for readiness) and fixed `app` service env defaults, wired `eslint-config-prettier` with `--max-warnings=0`, added `npm run typecheck`, optimized Next.js/Terraform/Trivy CI caching and Postgres readiness, added Dependabot `docker-compose` tracking, bounded Terraform provider versions (`~>`), and updated minor dependencies ([Nathan])
- **Cloud Scheduler OIDC authentication** - Migrated Cloud Scheduler HTTP jobs (`/api/cron/sync` and `/api/cron/weekly-notification`) from static bearer headers to short-lived Google-signed OIDC ID tokens verified against the dedicated scheduler service account and service audience (`google-auth-library`), keeping `CRON_SECRET` only as a local development fallback ([Nathan])

## Version 1.6.1 {#version-1.6.1}

**Released on <time datetime="2026-11-29">November 29, 2026</time>**

[7 issues completed][Milestone 7] by **[Nathan]**.

### Highlights

Version 1.6.1 is a maintenance, observability, and hardening release upgrading the ORM from EOL Prisma 6 to Prisma 7 with the PostgreSQL driver adapter, removing `prisma-field-encryption` and unused `Account` OAuth token columns, migrating Cloud Run tracing to OpenTelemetry v3 + GCP's native OTLP Telemetry API with log-trace correlation and Cloud Error Reporting, upgrading runtime/dev/Docker/Terraform dependencies, and applying general application and infrastructure hardening.

### Infrastructure & Maintenance

- **Prisma 7 upgrade & `@prisma/adapter-pg`** - Upgraded Prisma from EOL `6.19.3` to `7.10.1` with `@prisma/adapter-pg`, enabled verified TLS for remote PostgreSQL hosts, moved client generation to `lib/generated/prisma`, switched `Dockerfile.migrate` to non-root `USER node`, and grouped Prisma packages in Dependabot ([#217](https://github.com/nathanperkins/race-team-planner/issues/217) by [Nathan])
- **Drop `prisma-field-encryption` & unused OAuth columns** - Removed `prisma-field-encryption`, `crypto-js`, `@47ng/cloak` usage, and `PRISMA_FIELD_ENCRYPTION_KEY` across app, Docker, and Terraform configs, and dropped the unused `Account` OAuth token and metadata columns (`access_token`, `refresh_token`, `id_token`, `expires_at`, `token_type`, `scope`, `session_state`) via migrations ([#217](https://github.com/nathanperkins/race-team-planner/issues/217), [#258](https://github.com/nathanperkins/race-team-planner/issues/258) by [Nathan])
- **Dependency upgrades & cleanup** - Upgraded `lucide-react` (`1.83`), `p-retry` (`9.0`), `vitest` + `@vitest/*` (`5.1`), `@vitejs/plugin-react` (`6.3`), `@testing-library/jest-dom` (`8.0`), `jsdom` (`31.0`), `eslint` (`10.16`), `typescript` (`6.x`), `@types/node` (`26.x`), and `dotenv` (`18.0`), removed 3 unused OpenTelemetry packages, and reconciled Dependabot PRs ([#235](https://github.com/nathanperkins/race-team-planner/issues/235) by [Nathan])
- **OpenTelemetry v3 & native GCP OTLP tracing** - Removed the archived `@google-cloud/opentelemetry-cloud-trace-exporter`, upgraded `@opentelemetry/*` to v3, migrated Cloud Run trace export to GCP's native OTLP gRPC endpoint (`telemetry.googleapis.com:443`) with per-RPC ADC token refresh, enabled `telemetry.googleapis.com` and `roles/telemetry.tracesWriter`, and passed `GOOGLE_CLOUD_PROJECT` in Terraform ([#249](https://github.com/nathanperkins/race-team-planner/issues/249) by [Nathan])
- **Terraform v8, Postgres 17 Compose & Dependabot expansion** - Upgraded `hashicorp/google` (`7.15` → `8.12`) and `supabase/supabase` (`1.6` → `1.11`), aligned local `docker-compose.yml` Postgres to `17-alpine`, and added `vitest`, `opentelemetry`, `next`, `react`, and `terraform` groups to `.github/dependabot.yml` ([#251](https://github.com/nathanperkins/race-team-planner/issues/251) by [Nathan])
- **Cloud Run observability improvements** - Fixed Cloud Logging `severity` mapping (`WARNING`/`CRITICAL`), added OpenTelemetry log-to-trace correlation and Cloud Error Reporting formatting in Pino, tightened `BatchSpanProcessor` flush delay with explicit cron trace flushing and `service.version`, improved `/api/health` + added a Cloud Run `startup_probe`, and removed unused `roles/monitoring.metricWriter` ([#254](https://github.com/nathanperkins/race-team-planner/issues/254) by [Nathan])
- **General security & infrastructure hardening** - Applied application, authorization, TLS, secret scoping, container, and backup/restore hardening across the stack ([Nathan])

## Version 1.6 {#version-1.6}

**Released on <time datetime="2026-11-27">November 27, 2026</time>**

[28 issues completed][Milestone 6] by **[Nathan]**.

### Highlights

Version 1.6 delivers major quality-of-life improvements across events, authentication security, Discord notifications, and cloud infrastructure. User-facing updates include timezone selection across event views and forms, unsaved-changes protection in modals, clearer license and live-event badges, iRacing team membership warnings, and iRacing IDs on the roster. Under the hood, this release adds 1-hour Discord access revalidation, fixes multi-timeslot Discord notification bugs, upgrades the runtime to Node 26 LTS, hardens CI/CD and Docker builds, and introduces cost-saving controls for staging and Cloud Run.

### Events & Team Picker

- **Time zone selection** - Added time zone selection to the event viewer and create/edit custom event dialogs, displaying timezone abbreviations on every timeslot pill ([#168](https://github.com/nathanperkins/race-team-planner/issues/168) by [Nathan])
- **Unsaved changes confirmation** - Closing the team picker modal or custom event create/edit modal with pending edits now prompts for confirmation before discarding changes ([#55](https://github.com/nathanperkins/race-team-planner/issues/55), [#56](https://github.com/nathanperkins/race-team-planner/issues/56) by [Nathan])
- **iRacing team membership warning** - Timeslot details now display a warning indicator when a racer is assigned to a team they are not a member of on iRacing ([#161](https://github.com/nathanperkins/race-team-planner/issues/161) by [Nathan])
- **Open to All license badge** - Events with no license requirement now display a distinct "Open to All" badge instead of omitting the license indicator ([#81](https://github.com/nathanperkins/race-team-planner/issues/81) by [Nathan])
- **Muted LIVE badge for empty timeslots** - The `LIVE` badge and active timeslot pill now appear in a muted style when no community racers are registered in the live timeslot, reserving the pulsing highlight for active community races ([#152](https://github.com/nathanperkins/race-team-planner/issues/152) by [Nathan])
- **Single-class dropdown cleanup** - Hidden the "change car class" dropdown on registrations when an event only has a single car class ([#111](https://github.com/nathanperkins/race-team-planner/issues/111) by [Nathan])

### Roster

- **iRacing ID column** - Added each driver's iRacing Customer ID to the roster view ([#171](https://github.com/nathanperkins/race-team-planner/issues/171) by [Nathan])

### Discord Notifications

- **Car class in drop messages** - Roster change notifications now include the driver's car class when they drop from a race ([#170](https://github.com/nathanperkins/race-team-planner/issues/170) by [Nathan])
- **Fix: missing drop notification in team picker** - Removing an unassigned racer via the team picker now properly emits a drop notification ([#160](https://github.com/nathanperkins/race-team-planner/issues/160) by [Nathan])
- **Fix: racers-in-class count excluded team-assigned drivers** - Race registration notifications now include drivers already assigned to teams in the per-class racer list ([#173](https://github.com/nathanperkins/race-team-planner/issues/173) by [Nathan])
- **Fix: multi-timeslot team threads and drop timestamps** - Isolated team threads and drop timestamps per timeslot so multi-timeslot events always display the correct timeslot information, and skipped empty thread recreation on 404 ([#174](https://github.com/nathanperkins/race-team-planner/issues/174), [#175](https://github.com/nathanperkins/race-team-planner/issues/175) by [Nathan])

### Authentication & Security

- **1-hour access token expiration & role revalidation** - Sessions now automatically re-verify Discord guild membership and sync role/nickname changes once an hour, revoking access if a user leaves the server ([#156](https://github.com/nathanperkins/race-team-planner/issues/156) by [Nathan])
- **Confirmed Discord email required** - Phone-only or unverified-email Discord accounts now receive a clear error message instead of failing during sign-in ([#176](https://github.com/nathanperkins/race-team-planner/issues/176) by [Nathan])
- **Stop persisting Discord OAuth tokens (Prisma 7 prep)** - Stopped writing unused Discord OAuth token/metadata fields to `Account` and added a one-time migration clearing existing encrypted token columns ahead of Prisma 7 ([#237](https://github.com/nathanperkins/race-team-planner/issues/237) by [Nathan])
- **OAuth issuer & dependency security updates** - Configured explicit Discord OAuth issuer for RFC 9207 compliance and applied npm security patches ([Nathan])

### Sync & Performance

- **Regular iRacing team membership sync** - Automated the 4-hour sync job to keep iRacing team memberships up to date, including negative iRacing team IDs ([#172](https://github.com/nathanperkins/race-team-planner/issues/172), [#243](https://github.com/nathanperkins/race-team-planner/issues/243) by [Nathan])
- **Faster cold starts** - Parallelized startup instrumentation checks to reduce Cloud Run cold start latency ([#166](https://github.com/nathanperkins/race-team-planner/issues/166) by [Nathan])

### Infrastructure & Maintenance

- **Node.js 26 LTS upgrade** - Upgraded Docker images and CI from EOL Node 20 to Node 26 LTS, pinned via `.nvmrc` ([#196](https://github.com/nathanperkins/race-team-planner/issues/196) by [Nathan])
- **Cost-saving environment toggle & Cloud Run billing fix** - Added `scripts/toggle-env.sh` to pause/resume staging Cloud Scheduler jobs and Cloud Run ingress without disturbing DNS or Discord ([#227](https://github.com/nathanperkins/race-team-planner/issues/227) by [Nathan]), capped Cloud Run service max instances to `1` with request-based billing (`cpu_idle = true`), and tuned Cloud Run OpenTelemetry telemetry for request-based CPU throttling
- **Hardened deployments & Docker builds** - Updated `scripts/deploy.sh` with immutable git SHA image tags, dirty-tree protection for prod, and automatic `app_name` extraction from `.tfvars` ([#198](https://github.com/nathanperkins/race-team-planner/issues/198), [#239](https://github.com/nathanperkins/race-team-planner/pull/239) by [Nathan]), updated Artifact Registry cleanup policies to retain the 3 most recent versions per image alongside `:latest` for safe rollbacks, and improved Docker layer caching, `.dockerignore`, and `Dockerfile.migrate` Prisma version syncing ([#200](https://github.com/nathanperkins/race-team-planner/issues/200) by [Nathan])
- **CI, Dependabot & release automation** - Upgraded CI with concurrency, least-privilege permissions, Postgres 17, and PR Docker build verification ([#199](https://github.com/nathanperkins/race-team-planner/issues/199) by [Nathan]), added grouped weekly Dependabot updates ([#197](https://github.com/nathanperkins/race-team-planner/issues/197) by [Nathan]), added `.github/release.yml` with the `1.6.0` version bump ([#201](https://github.com/nathanperkins/race-team-planner/issues/201) by [Nathan]), and removed legacy beads tracking config ([#233](https://github.com/nathanperkins/race-team-planner/pull/233) by [Nathan])
- **React 19 & test reliability** - Eliminated `setState` inside `useEffect` hooks for React 19 compatibility ([#178](https://github.com/nathanperkins/race-team-planner/issues/178) by [Nathan]), resolved strict TypeScript errors in test fixtures ([#179](https://github.com/nathanperkins/race-team-planner/issues/179) by [Nathan]), and fixed Escape-key handler and async loading-state test races ([#219](https://github.com/nathanperkins/race-team-planner/pull/219), [#232](https://github.com/nathanperkins/race-team-planner/pull/232) by [Nathan])

## Version 1.5 {#version-1.5}

**Released on <time datetime="2026-03-18">March 18, 2026</time>**

[3 issues completed][Milestone 5] by **[Nathan]**.

### Highlights

Version 1.5 focuses on cleaning up test reliability, improving the organization of custom events, and enhancing the localized experience for Discord notifications. Significant updates include a unified form for custom event management, full support for multi-timeslot custom events, and much cleaner date/time formatting in Discord that automatically adapts to the user's local timezone.

### Custom Events

- **Unified event management** - Extracted custom event form logic to a shared component and increased validation coverage using Zod ([#163](https://github.com/nathanperkins/race-team-planner/issues/163) by [Nathan])
- **Multi-timeslot support** - Custom events now support multiple race times, consistent with iRacing-hosted events ([#163](https://github.com/nathanperkins/race-team-planner/issues/163) by [Nathan])
- **Layout fix for descriptions** - Fixed a bug where event descriptions were displayed below the timeslot list; they are now correctly placed above the location and weather details ([#164](https://github.com/nathanperkins/race-team-planner/issues/164) by [Nathan])

### Discord Notifications

- **Full date and localized timestamps** - Timeslot dividers in Discord notifications now use native Discord timestamps. This ensures the full date is displayed and all times are automatically converted to each user's local timezone ([#165](https://github.com/nathanperkins/race-team-planner/issues/165) by [Nathan])

### Infrastructure & Testing

- **Improved test reliability** - Refactored various tests to use `findBy*` queries instead of suboptimal `waitFor` wrapping, resolving several linter warnings about unused imports ([#163](https://github.com/nathanperkins/race-team-planner/issues/163) by [Nathan])

## Version 1.4 {#version-1.4}

**Released on <time datetime="2026-03-15">March 15, 2026</time>**

[8 issues completed][Milestone 4] by **[Nathan]** and **[Steven]**.

### Highlights

Version 1.4 focuses on better UI feedback, improved team picker interactions, and refined Discord notifications. Key updates include standardizing alerts across the app, bringing team creation inline for the picker, and handling edge cases in multi-timeslot event registrations more gracefully.

### User Experience

- **Standardized alerts and popups** - Standardized alerts and popups style and sizing across the app for visual consistency ([#157](https://github.com/nathanperkins/race-team-planner/issues/157) by [Steven])
- **Loading indicators** - Added a loading indicator when an action takes too long, providing better visual feedback during background processes ([#96](https://github.com/nathanperkins/race-team-planner/issues/96) by [Nathan])

### Discord Notifications

- **Pinned thread posts** - The main post within event and team discussion threads is now pinned automatically for easy access ([#155](https://github.com/nathanperkins/race-team-planner/issues/155) by [Steven])
- **Team aliases in titles** - Changed team thread titles to use the team alias instead of the full team name, making them cleaner and easier to read ([#158](https://github.com/nathanperkins/race-team-planner/issues/158) by [Steven])
- **Better distinct timeslot registrations** - Roster change notifications now make it clear when a racer drops one registration but is still registered in another timeslot in the same event ([#147](https://github.com/nathanperkins/race-team-planner/issues/147) by [Nathan])

### Events

- **Live event highlighting** - Event timeslots are now visually highlighted when live, and crossed out only after their end time has passed ([#153](https://github.com/nathanperkins/race-team-planner/issues/153) by [Steven])

### Team Picker

- **Inline team creation** - Using the "create team" feature within the team picker now updates correctly in place ([#50](https://github.com/nathanperkins/race-team-planner/issues/50) by [Steven])
- **Missing registration warnings** - The UI will now block or warn racers that aren't assigned to the necessary iRacing teams based on the parameters of the event ([#34](https://github.com/nathanperkins/race-team-planner/issues/34) by [Steven])

## Version 1.3 {#version-1.3}

**Released on <time datetime="2026-03-02">March 2, 2026</time>**

[9 issues completed][Milestone 3] by **[Nathan]** and **[Kaelan]**.

### Highlights

Version 1.3 focuses on Discord notification accuracy and calendar export improvements. The biggest changes are a critical fix for event thread duplication when saving teams, a fix for registration notifications showing Discord usernames instead of server nicknames, and clearer roster change notifications that now include the timeslot and distinguish between "Dropped from Race" and "Unassigned from Team".

### Discord Notifications

- **Timeslot in roster changes** - Roster change notifications now include a Discord timestamp showing which timeslot was affected, making it easier to understand updates at a glance when an event has multiple race times ([#135](https://github.com/nathanperkins/race-team-planner/issues/135) by [Nathan])
- **Clearer dropped vs unassigned labels** - Roster change notifications now show distinct sections: "⬇️ Unassigned from Team" for drivers moved back to unassigned (still registered) and "🚫 Dropped from Race" for drivers removed from the event entirely ([#130](https://github.com/nathanperkins/race-team-planner/issues/130) by [Nathan])
- **Fix: event thread duplicated on team save** - Saving team assignments was posting a new event thread message instead of editing the existing one, resulting in a stale pinned post and duplicate content. Fixed by fetching the oldest messages to reliably locate the bot's roster post ([#142](https://github.com/nathanperkins/race-team-planner/issues/142) by [Nathan])
- **Fix: duplicate replies posted in event thread** - Every update to an event discussion thread (registration, drop, team save) was posting a new reply instead of editing the original post. Discord forum thread starter messages have the same ID as the thread itself and are not returned by the standard messages endpoint. Fixed by directly fetching the starter message first before falling back to the older message search ([#146](https://github.com/nathanperkins/race-team-planner/issues/146) by [Nathan])
- **Fix: registration notification showed Discord username** - In some cases, race registration notifications were showing a user's global Discord username instead of their server nickname. Fixed by making the login process more robust and adding an admin action to backfill missing nicknames ([#138](https://github.com/nathanperkins/race-team-planner/issues/138) by [Nathan])
- **Fix: incorrect team shown in move notifications** - Moving a driver from unassigned to a team was sometimes reported as a move from a previous team instead of from unassigned, due to a stale snapshot lookup. Now correctly detected as an assignment from unassigned ([#134](https://github.com/nathanperkins/race-team-planner/issues/134) by [Nathan])

### Events

- **Fix: calendar end time used duration instead of session end** - Calendar exports were computing the end time using a fixed race duration, which did not account for practice, qualifying, and grid time. The export now uses the actual session end time ([#136](https://github.com/nathanperkins/race-team-planner/issues/136) by [Nathan])
- **Fix: calendar location removed to prevent map routing** - Calendar exports were setting the track name as a map location, which caused Google Maps and some car integrations to attempt navigation to the physical track. The track name now appears in the event description instead ([#137](https://github.com/nathanperkins/race-team-planner/issues/137) by [Nathan])

### Observability

- **Fix: tracing spans missing** - API traces were frequently missing root spans or Prisma spans due to incorrect span suppression and a Cloud Run SIGTERM timing issue. Fixed by disabling incoming HTTP span suppression and tightening the OTel flush timeout on shutdown ([#126](https://github.com/nathanperkins/race-team-planner/issues/126) by [Kaelan])

## Version 1.2 {#version-1.2}

**Released on <time datetime="2026-02-23">February 23, 2026</time>**

[16 issues completed][Milestone 2] by **[Nathan]**, **[Steven]**, and **[Kaelan]**.

### Highlights

Version 1.2 focuses on performance, observability, and quality-of-life improvements. The biggest user-facing changes are a new calendar export feature, improved Discord event posts with per-class unassigned driver groups, and significantly faster UI response times throughout the app. Under the hood, this release introduces structured logging, OpenTelemetry tracing, and a real-database integration test suite.

### Feedback Results

Thanks to our community members for [these suggestions][Feedback 2]!

- **Zarah** - Add a calendar export button to timeslots and the registration page ([#116](https://github.com/nathanperkins/race-team-planner/issues/116) by [Nathan])

### Events

- **Calendar export** - Added "Add to Calendar" button on each race timeslot and the My Registrations page, supporting Google Calendar, Outlook, and Apple Calendar / .ics download. Button is hidden for past races. Includes a link back to the app event page and the Discord thread when available ([#116](https://github.com/nathanperkins/race-team-planner/issues/116) by [Nathan])
- **Optimistic event modal** - Event details modal now opens instantly using cached event data, eliminating the visible delay before the modal appeared ([#107](https://github.com/nathanperkins/race-team-planner/issues/107) by [Nathan])
- **Old event link fix** - Opening a link to an older event (e.g. from My Registrations) now correctly shows the event modal instead of landing on a blank events page ([#103](https://github.com/nathanperkins/race-team-planner/issues/103) by [Kaelan])
- **Filter performance** - Events page filter controls now respond quicker, and async data fetching runs in parallel ([#98](https://github.com/nathanperkins/race-team-planner/issues/98) by [Kaelan])
- **Mobile header overlap fix** - Fixed events overlapping the top bar on mobile screens ([#122](https://github.com/nathanperkins/race-team-planner/issues/122) by [Nathan])

### Discord Notifications

- **Car class groups for unassigned drivers** - Unassigned drivers in event discussion posts are now grouped by car class with a separate header per class (e.g. **Unassigned - GT3**, **Unassigned - GTP**) ([#114](https://github.com/nathanperkins/race-team-planner/issues/114) by [Nathan])
- **Class change notifications** - Changing your own car class on a registration now sends a Discord notification to the event thread ([#91](https://github.com/nathanperkins/race-team-planner/issues/91) by [Kaelan])
- **Reduced thread inactivity** - Discord event and team threads now auto-archive after 1 day of inactivity instead of 1 week, keeping the Discord sidebar cleaner ([#125](https://github.com/nathanperkins/race-team-planner/issues/125) by [Nathan])
- **Mobile Discord link fix** - Discord thread links in event and team details now open correctly on Android and iOS, falling back to `https://` URL instead of the `discord://` deep link which is not reliably registered on mobile browsers ([#128](https://github.com/nathanperkins/race-team-planner/issues/128) by [Nathan])

### Performance

- **Faster registration actions** - Parallelized database and Discord calls across registration, team assignment, and drop flows, significantly reducing action latency ([Kaelan])
- **Refactored save flow** - Admin save team edits completely refactored to minimize sequential database round-trips ([Kaelan])

### Observability

- **Structured logging** - Replaced all `console.log` calls with a leveled structured logger (`debug`, `info`, `warn`, `error`). Log output is now JSON in production for easier querying ([#101](https://github.com/nathanperkins/race-team-planner/issues/101) by [Nathan])
- **Log level override** - Added `LOG_LEVEL` environment variable to control logging verbosity without redeploying ([#102](https://github.com/nathanperkins/race-team-planner/issues/102) by [Nathan])
- **OpenTelemetry tracing** - Added distributed tracing with OTLP export, enabling visibility into API latency across services ([#105](https://github.com/nathanperkins/race-team-planner/issues/105) by [Kaelan])

### Infrastructure

- **Integration test suite** - Added a real-database integration test runner using a separate PostgreSQL instance, enabling tests that verify actual database behavior ([#124](https://github.com/nathanperkins/race-team-planner/issues/124) by [Nathan])
- **Cloud Run labels** - Added resource labels to Cloud Run jobs and services for easier per-service cost tracking in billing ([#99](https://github.com/nathanperkins/race-team-planner/issues/99) by [Nathan])
- **Aggressive image pruning** - Docker image cleanup policy tightened to remove unused images sooner, reducing Artifact Registry storage costs ([#100](https://github.com/nathanperkins/race-team-planner/issues/100) by [Nathan])

### Documentation

- **Onboarding video** - Published a User Guide video walkthrough explaining the app features and Discord notification settings. A link to the video appears in the sidebar when `USER_GUIDE_URL` is configured ([#17](https://github.com/nathanperkins/race-team-planner/issues/17) by [Steven], sidebar link by [Nathan])

## Version 1.1 {#version-1.1}

**Released on <time datetime="2026-02-16">February 16, 2026</time>**

[48 issues completed][Milestone 1] by **[Nathan]**, **[Steven]**, and **[Kaelan]**.

### Highlights

Version 1.1 focuses on improving the Discord notification system, enhancing race eligibility handling, and refining the team picker experience. This release includes significant improvements to notification clarity, better visual indicators for race eligibility, and numerous bug fixes.

WARNING: you may find that certain actions are slow in this release (registering, dropping, picking teams) due to high latency handling Discord notifications. We will be addressing this in future releases.

### Feedback Results

Thanks to our testers for [these suggestions and bug reports][Feedback 1]!

- **Max** - Add a badge to events in the list you are registered for ([#18](https://github.com/nathanperkins/race-team-planner/issues/18) by [Nathan])

### Discord Notifications

#### Enhanced Notification System

- **Simplified registration notifications** - Reduced notification size by consolidating event info and showing only same-class racers, making notifications easier to scan at a glance ([#85](https://github.com/nathanperkins/race-team-planner/issues/85) by [Nathan])
- **Include new registrant in member lists** - New race registrations now appear in the "Racers in Class" section of notifications ([#86](https://github.com/nathanperkins/race-team-planner/issues/86) by [Nathan])
- **Thread-based notifications** - Registration notifications are now posted in both the main channel and the event thread ([#22](https://github.com/nathanperkins/race-team-planner/issues/22) by [Steven])
- **Join Event button** - Added quick-action button to join races directly from Discord notifications and event threads ([#11](https://github.com/nathanperkins/race-team-planner/issues/11) by [Steven], [#83](https://github.com/nathanperkins/race-team-planner/issues/83) by [Nathan])
- **Roster display** - Added "Already Registered" list showing other racers in registration notifications ([#33](https://github.com/nathanperkins/race-team-planner/issues/33) by [Steven])

#### Thread Management

- **Event-level threads** - Changed from race-specific to event-level discussion threads for better organization ([#2](https://github.com/nathanperkins/race-team-planner/issues/2) by [Steven])
- **Thread recovery** - Automatically creates new discussion threads if previous ones are lost or deleted ([#20](https://github.com/nathanperkins/race-team-planner/issues/20) by [Steven])
- **Multi-timeslot support** - Event discussion posts now properly show teams for all time slots ([#60](https://github.com/nathanperkins/race-team-planner/issues/60) by [Nathan])
- **Team thread links** - Added navigation links back to main event thread from team threads ([#57](https://github.com/nathanperkins/race-team-planner/issues/57) by [Steven])
- **Thread link fixes** - Fixed team thread links to work in both Discord app and browser ([#3](https://github.com/nathanperkins/race-team-planner/issues/3) by [Nathan])

#### Notification Updates

- **Live updates** - Discussion posts are now edited in place instead of creating new replies ([#7](https://github.com/nathanperkins/race-team-planner/issues/7) by [Nathan])
- **Team updates** - Adding members to existing teams now updates the team notification ([#8](https://github.com/nathanperkins/race-team-planner/issues/8) by [Nathan])
- **Driver mentions** - Team creators are now tagged when teams are formed ([#46](https://github.com/nathanperkins/race-team-planner/issues/46) by [Nathan])
- **Thread membership** - All involved drivers are automatically added to event and team threads ([#4](https://github.com/nathanperkins/race-team-planner/issues/4), [#65](https://github.com/nathanperkins/race-team-planner/issues/65), [#66](https://github.com/nathanperkins/race-team-planner/issues/66) by [Nathan])

#### Notification Fixes

- **Drop notifications** - Fixed missing notifications when drivers drop from registrations or teams ([#61](https://github.com/nathanperkins/race-team-planner/issues/61), [#64](https://github.com/nathanperkins/race-team-planner/issues/64) by [Steven])
- **First registration** - Fixed missing notification when registering for an event with no existing registrations ([#94](https://github.com/nathanperkins/race-team-planner/issues/94) by [Nathan])
- **Discussion post updates** - Event and team discussion posts now update when drivers drop from events, and unassigned drivers are properly shown ([#92](https://github.com/nathanperkins/race-team-planner/issues/92) by [Nathan])
- **Car class changes** - Changing a team's car class now properly updates and sends notifications ([#62](https://github.com/nathanperkins/race-team-planner/issues/62) by [Nathan])
- **Empty event handling** - Fixed notification errors when teams are picked for events with no registrations ([#63](https://github.com/nathanperkins/race-team-planner/issues/63) by [Steven])

### Race Eligibility & Safety

- **Ineligibility indicators** - Added red X shield icon next to racers registered for races they're ineligible for due to license or safety rating ([#77](https://github.com/nathanperkins/race-team-planner/issues/77) by [Nathan])
- **Registration warnings** - Show warning popup when ineligible users attempt to register for a race, but allow them to proceed ([#78](https://github.com/nathanperkins/race-team-planner/issues/78) by [Nathan])
- **Eligibility tooltips** - Added tooltips explaining why racers are ineligible for specific races ([#80](https://github.com/nathanperkins/race-team-planner/issues/80) by [Nathan])
- **Safety score improvements** - Enhanced handling of races with safety score requirements - shows warnings without blocking registration ([#32](https://github.com/nathanperkins/race-team-planner/issues/32) by [Kaelan])
- **Unknown safety score handling** - Added score badges for all racers, marking those with unknown stats as ineligible with red X shield ([#79](https://github.com/nathanperkins/race-team-planner/issues/79) by [Nathan])

### Events Page

- **Registration badges** - Events you're registered for now show a clear "Registered" badge in the events list ([#18](https://github.com/nathanperkins/race-team-planner/issues/18) by [Nathan])
- **Completed event handling** - Improved visibility of completed races with dimmed styling and sorted to bottom of list ([#75](https://github.com/nathanperkins/race-team-planner/issues/75), [#82](https://github.com/nathanperkins/race-team-planner/issues/82) by [Steven])
- **Change class button** - Re-added the ability to change car class from event details page, avoiding the drop/re-add workflow and enabling better Discord notifications ([#42](https://github.com/nathanperkins/race-team-planner/issues/42) by [Steven])
- **UI refinements** - Removed dropdown triangle from "Pick Teams" button since it's now a single-click action ([#41](https://github.com/nathanperkins/race-team-planner/issues/41) by [Steven])
- **Simplified controls** - Moved complex admin controls to team picker, streamlined event page for cleaner interface ([#9](https://github.com/nathanperkins/race-team-planner/issues/9) by [Steven])

### Team Picker

- **Immutable team names** - Team names can no longer be changed after initial creation to prevent Discord thread name mismatches ([#68](https://github.com/nathanperkins/race-team-planner/issues/68) by [Nathan])
- **Remove from team** - Fixed bug preventing removal of team members when Discord threads exist - now only blocks moving between teams ([#93](https://github.com/nathanperkins/race-team-planner/issues/93) by [Nathan])
- **Confirmation dialog** - Added confirmation modal showing diff of all changes, highlighting destructive changes (team moves, class changes) and which Discord threads will be created ([#5](https://github.com/nathanperkins/race-team-planner/issues/5) by [Steven])
- **Stable class sorting** - Fixed unassigned racer class groups shifting position while dragging drivers to teams ([#74](https://github.com/nathanperkins/race-team-planner/issues/74) by [Steven])
- **Rebalance fixes** - Team rebalance button now creates the correct number of teams based on max-per-team constraint ([#6](https://github.com/nathanperkins/race-team-planner/issues/6) by [Steven])
- **Performance fix** - Resolved infinite loading when removing newly registered drivers from team assignments ([#10](https://github.com/nathanperkins/race-team-planner/issues/10) by [Steven])

### User Experience

- **My Registrations sorting** - Upcoming events now show first ([#29](https://github.com/nathanperkins/race-team-planner/issues/29) by [Nathan])
- **Lock tooltip** - Moved iRacing ID lock explanation to a tooltip for cleaner UI ([#23](https://github.com/nathanperkins/race-team-planner/issues/23) by [Steven])
- **Modal scroll fix** - Disabled background scroll when event details modal is open ([#31](https://github.com/nathanperkins/race-team-planner/issues/31) by [Steven])
- **Badge styling** - Improved appearance of race badges to look more consistent ([#76](https://github.com/nathanperkins/race-team-planner/issues/76) by [Steven])
- **Expired event labels** - Fixed confusing "Teams pending assignment" message for expired events ([#52](https://github.com/nathanperkins/race-team-planner/issues/52) by [Steven])
- **Icon alignment** - Fixed misaligned thread icon in team picker ([#51](https://github.com/nathanperkins/race-team-planner/issues/51) by [Steven])

### Project Updates

- **Public release** - Renamed project and moved to public repository ([#27](https://github.com/nathanperkins/race-team-planner/issues/27) by [Nathan])
- **Legacy app retirement** - Decommissioned the previous planner application ([#54](https://github.com/nathanperkins/race-team-planner/issues/54) by [Steven])

## Version 1.0 {#version-1.0}

**Released on <time datetime="2026-02-09">February 9, 2026</time>**

All work completed by **[Nathan]** and **[Steven]**.

### Feedback Results

Thanks to our testers for these suggestions and bug reports!

- **Jacob G** - Move driver count to the timeslot.
- **Alex V** - Redirect users to the events page after onboarding.
- **Max L** - Add a confirmation dialog when changing the iRacing ID.
- **Alex V** - Open the user profile using the profile picture in the sidebar, instead of having a separate link.
- **Chris E** - `Sort By` is broken in the events view. We have removed that feature for now.
- **Jason** - Write the event and team thread titles with pacific time instead of UTC.
- **Alex V** - Remove redundant and inaccurate "times shown in UTC" message on events page.
- **Alex V** - Fix alignment on sign out button.
- **Alex V** - Fix incorrect week numbers for events list.

### Major Views

- **Events** - List of upcoming events with sorting and filters.
- **Event Details** - Race registration and team assignments.
- **Roster** - User iRacing data and number of events.
- **Team Expectations** - Expectations for racing events.
- **My Registrations** - Registrations for the current user.
- **Profile** - User profile and expectations.
- **Changelog** - Log of changes to the application by version.
- **Report Feedback** - Report feedback and bugs.
- **(Admin only) Registration** - Register racers for an event.
- **(Admin only) Team Picker** - Assign racers to teams for a specific event.
- **(Admin only) Admin Panel** - Manage events, teams, users, and notifications.

### Notifications / Threads

- **New user onboarded** notification.
- **New race registration** notification.
- **Teams assigned** notification.
- **Weekly upcoming events** notification (sent every Wednesday at 8:00 PM PST).
- **Discussion post (or thread)** per registered event (created when teams are picked).
- **Discussion post (or thread)** per registered team (created when teams are picked).

### Features

- **Discord user login** with roles pulled from the Discord server.
- **Automated sync** with the iRacing API for event, racer, and team data.
- **Onboarding flow** for new users with expectations and profile setup.

[Kaelan]: https://github.com/klanmiko
[Nathan]: https://github.com/nathanperkins
[Steven]: https://github.com/stevencase243
[Milestone 1]: https://github.com/nathanperkins/race-team-planner/issues?q=milestone%3A1.1+is%3Aclosed+reason%3Acompleted
[Milestone 2]: https://github.com/nathanperkins/race-team-planner/issues?q=milestone%3A1.2%20is%3Aclosed%20reason%3Acompleted%20is%3Aissue
[Milestone 3]: https://github.com/nathanperkins/race-team-planner/issues?q=milestone%3A1.3%20is%3Aclosed%20reason%3Acompleted
[Milestone 4]: https://github.com/nathanperkins/race-team-planner/issues?q=milestone%3A1.4%20is%3Aclosed%20reason%3Acompleted
[Milestone 5]: https://github.com/nathanperkins/race-team-planner/issues?q=milestone%3A1.5%20is%3Aclosed%20reason%3Acompleted
[Milestone 6]: https://github.com/nathanperkins/race-team-planner/issues?q=milestone%3A1.6%20is%3Aclosed%20reason%3Acompleted%20is%3Aissue
[Milestone 7]: https://github.com/nathanperkins/race-team-planner/issues?q=milestone%3A1.6.1%20is%3Aclosed%20reason%3Acompleted%20is%3Aissue
[Milestone 8]: https://github.com/nathanperkins/race-team-planner/issues?q=milestone%3A1.7%20is%3Aclosed%20reason%3Acompleted%20is%3Aissue
[Milestone 9]: https://github.com/nathanperkins/race-team-planner/issues?q=milestone%3A1.6.2%20is%3Aclosed%20reason%3Acompleted%20is%3Aissue
[Milestone 10]: https://github.com/nathanperkins/race-team-planner/issues?q=milestone%3A1.8%20is%3Aclosed%20reason%3Acompleted%20is%3Aissue
[Milestone 11]: https://github.com/nathanperkins/race-team-planner/issues?q=milestone%3A1.7.1%20is%3Aclosed%20reason%3Acompleted%20is%3Aissue
[Milestone 12]: https://github.com/nathanperkins/race-team-planner/issues?q=milestone%3A1.7.2%20is%3Aclosed%20reason%3Acompleted%20is%3Aissue
[Milestone 13]: https://github.com/nathanperkins/race-team-planner/issues?q=milestone%3A1.7.3%20is%3Aclosed%20reason%3Acompleted%20is%3Aissue
[Milestone 14]: https://github.com/nathanperkins/race-team-planner/issues?q=milestone%3A1.7.4%20is%3Aclosed%20reason%3Acompleted%20is%3Aissue
[Milestone 15]: https://github.com/nathanperkins/race-team-planner/milestone/15
[Milestone 16]: https://github.com/nathanperkins/race-team-planner/issues?q=milestone%3A1.7.5%20is%3Aclosed%20reason%3Acompleted%20is%3Aissue
[Milestone 17]: https://github.com/nathanperkins/race-team-planner/issues?q=milestone%3A1.8.1%20is%3Aclosed%20reason%3Acompleted%20is%3Aissue
[Milestone 18]: https://github.com/nathanperkins/race-team-planner/milestone/18
[Milestone 19]: https://github.com/nathanperkins/race-team-planner/milestone/19
[Milestone 20]: https://github.com/nathanperkins/race-team-planner/milestone/20
[Milestone 21]: https://github.com/nathanperkins/race-team-planner/milestone/21
[Milestone 22]: https://github.com/nathanperkins/race-team-planner/milestone/22
[Milestone 23]: https://github.com/nathanperkins/race-team-planner/milestone/23
[Feedback 1]: https://github.com/nathanperkins/race-team-planner/issues?q=milestone%3A1.1%20is%3Aclosed%20reason%3Acompleted%20label%3Afeedback
[Feedback 2]: https://github.com/nathanperkins/race-team-planner/issues?q=milestone%3A1.2%20is%3Aclosed%20reason%3Acompleted%20label%3Afeedback
