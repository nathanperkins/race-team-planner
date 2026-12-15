Feature: iRacePlan strategy link auto-sync

  @fixme
  Scenario: Upcoming race team slot is automatically linked to a matching team planning and notifies its Discord thread once
    Given an upcoming race team slot without an iRacePlan strategy link and an existing Discord team thread
    And iRacePlan has a matching team planning for the same iRacing team, timeslot window, and track
    When iRacePlan strategy link sync runs for upcoming races
    Then the race team slot is linked to the validated "https://iraceplan.com/plannings/sebring-12h-blue" strategy URL
    And a Discord team thread overview refresh and one-time silent discovery message are queued for that race team slot

  @fixme
  Scenario: Existing manually entered strategy links are preserved without overwriting or re-notifying Discord
    Given an upcoming race team slot with a manually entered iRacePlan strategy link and an existing Discord team thread
    And iRacePlan has a different matching team planning for that same team, timeslot window, and track
    When iRacePlan strategy link sync runs for upcoming races
    Then the race team slot keeps its manually entered strategy link unchanged
    And no Discord team thread refresh or discovery message is queued

  @fixme
  Scenario: Re-running sync after a strategy link is already populated is idempotent
    Given an upcoming race team slot already linked to its matching iRacePlan strategy plan
    When iRacePlan strategy link sync runs again for upcoming races
    Then no race team strategy links are modified
    And no Discord team thread refresh or discovery message is queued

  @fixme
  Scenario: Individual plannings and mismatched teams, tracks, or timeslots are ignored
    Given an upcoming race team slot without an iRacePlan strategy link
    And iRacePlan returns only a solo planning alongside team plannings with mismatched team, track, or timeslot
    When iRacePlan strategy link sync runs for upcoming races
    Then the race team slot remains without a strategy link
    And no Discord team thread refresh or discovery message is queued

  @fixme
  Scenario: Ambiguous matches skip auto-linking instead of guessing the wrong strategy plan
    Given an upcoming race team slot without an iRacePlan strategy link
    And iRacePlan returns multiple conflicting team plannings that remain ambiguous for that team, timeslot window, track, and event name
    When iRacePlan strategy link sync runs for upcoming races
    Then the race team slot remains without a strategy link
    And no Discord team thread refresh or discovery message is queued

  @fixme
  Scenario: Unconfigured iRacePlan integration performs a clean silent no-op
    Given an upcoming race team slot without an iRacePlan strategy link
    And the iRacePlan integration is not configured
    When iRacePlan strategy link sync runs for upcoming races
    Then the sync completes as a clean silent no-op with no errors or alerts
    And no race team strategy links are modified

  @fixme
  Scenario: External iRacePlan API failure is visibly reported to admins without blocking other syncs or modifying links
    Given an upcoming race team slot with an existing strategy link and another slot without a link
    And the iRacePlan integration is configured but the external service fails or is rate-limited
    When iRacePlan strategy link sync runs for upcoming races
    Then the sync failure is visibly recorded for admin sync status, manual sync feedback, and sustained failure alerting
    And event sync and results sync are not aborted
    And no race team strategy links are modified

  @fixme
  Scenario: Historical backfill links past plannings with strategies while skipping empty post-race shells
    Given completed past race team slots including missing links and an existing manually entered link
    And iRacePlan history contains a matching planning with a configured strategy and an empty post-race planning shell
    When the one-time historical iRacePlan backfill runs
    Then only the unlinked past team slot with a strategy-bearing planning is populated
    And empty post-race planning shells and existing manually entered links are left untouched
    And zero Discord team thread updates or discovery messages are queued

  @fixme
  Scenario: Admin editing a strategy link sees the auto-sync callout when iRacePlan auto-sync is enabled
    Given I am signed in as "Alice"
    And iRacePlan auto-sync is enabled for upcoming teams
    When I open the team strategy link editor on an upcoming event
    Then I see the iRacePlan auto-sync callout explaining that links sync automatically and manual entries are preserved
    And I can enter and save a manual iRacePlan strategy link

  @fixme
  Scenario: Admin editing a strategy link does not see the auto-sync callout when iRacePlan auto-sync is disabled
    Given I am signed in as "Alice"
    And iRacePlan auto-sync is disabled for upcoming teams
    When I open the team strategy link editor on an upcoming event
    Then I do not see the iRacePlan auto-sync callout
    And I can enter and save a manual iRacePlan strategy link
