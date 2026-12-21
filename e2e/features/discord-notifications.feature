Feature: Discord notifications

  Scenario: New events announcement uses shortened series-grouped format even for single-event drops
    Given a single newly discovered upcoming event with multiple race timeslots and car classes
    When the new events Discord announcement is built
    Then it produces a single shortened series-grouped embed listing duration and sorted car classes on the header
    And the embed links the week and track with date only while omitting individual race timeslots
    And every generated Discord embed stays within Discord character limits

  Scenario: Multi-series season rollout groups events by series chronologically with shared metadata and clickable week bullets
    Given 7 newly discovered events spanning multiple series and weeks in unsorted order
    When the new events Discord announcement is built
    Then it groups the events under bold series headers ordered chronologically with duration, sorted car classes, and week counts
    And each series lists its weeks chronologically as clickable bullets without individual race timeslots
    And every generated Discord embed stays within Discord character limits

  Scenario: Large multi-series new events rollout splits across continuation embeds with no orphaned series headers
    Given a large multi-week rollout of 45 newly discovered events across a full season
    When the new events Discord announcement is built
    Then it splits across multiple continuation embeds with no orphaned series headers
    And any series spanning an embed boundary repeats its bold header with "(cont.)"
    And all 45 events appear in the digest while staying within Discord character limits

  Scenario: New events announcement handles cross-year season rollovers, pre-anchor dates, and invalid dates gracefully
    Given newly discovered events spanning a cross-year season rollover alongside a pre-anchor date and an invalid date
    When the new events Discord announcement is built
    Then the cross-year rollover sorts chronologically from Season 4 Week 13 into next year's Season 1 Week 1
    And the pre-anchor and invalid-date events render safely with "Unscheduled" last and no NaN timestamps

  Scenario: Event thread overview includes duration and sporting pit rules when known and omits them when unset
    Given an event thread payload with timeslots, car classes, and assigned teams
    When the event thread overview is built for a known sporting ruleset "NEC" and for an unset sporting ruleset
    Then the known-ruleset event overview includes the race duration and sporting pit rules summary alongside track, timeslots, classes, and rosters
    And the unset-ruleset event overview omits the Duration and Pit Rules sections

  Scenario: Team thread overview includes crew, sporting pit rules when known, and a validated strategy plan link
    Given a team thread payload for crew members with an iRacePlan strategy link and sporting ruleset "IMSA"
    When the team thread overview is built
    Then the team thread embed displays the team crew, car class, race start time, sporting pit rules, and iRacePlan link
    And the team thread action buttons include "View Event", "View Main Event Thread", and "Open iRacePlan"
    And unsafe event or non-iRacePlan strategy URLs are omitted from the team thread embed and action buttons

  Scenario: Race result announcement celebrates Podium and Dentistry awards with clean rate and links
    Given a verified finished team race result earning both a Gold Podium Trophy and a Gold Dentistry Award
    When the race result Discord announcement is built
    Then the race result embed highlights the finish position, Podium Trophy, Dentistry Award with clean rate, incidents, and sorted drivers
    And the race result action buttons include the official iRacing result, View Event, and View Trophy Room links
    And a disqualified result omits Podium and Dentistry awards and the Trophy Room button

  Scenario: Weekly schedule summary lists upcoming weekend events, duration, timeslots, classes, and registrations
    Given 2 upcoming weekend events where one has registered drivers and one has no registrations yet
    When the weekly schedule Discord summary is built
    Then it produces 2 weekly schedule embeds with race duration when known, sorted race times, sorted car classes, and event links
    And the registered event mentions signed-up drivers while the empty event invites the first registration
    And every generated Discord embed stays within Discord character limits

  Scenario: Registration and onboarding announcements surface race duration, class signups, roster changes, and missing team invites
    Given a race registration with same-class drivers, a roster change summary with a dropped driver, and a newly onboarded member missing a required team
    When the registration, roster change, and onboarding Discord announcements are built
    Then the registration embed lists race duration when known, same-class drivers, and How to Sign Up instructions
    And the roster change embed summarizes the drop with prior team and remaining timeslots
    And the onboarding embed includes the member's iRacing ID and an admin callout for missing required team invites

  Scenario: Team thread refreshes and posts a silent notification when an upcoming strategy link is added, updated, or cleared
    Given an upcoming race team slot with an existing Discord team thread
    When its iRacePlan strategy link is added, updated, or cleared by an admin or auto-sync
    Then the team thread overview and action buttons are refreshed to reflect the current strategy link
    And a silent strategy link change notification message without everyone or here pings is posted in the team thread
    And unchanged repeat syncs and historical past-race backfills post no team thread notification

  Scenario: Manual Event Spotlight embed renders custom headline, pitch, event details, and sanitized action links
    Given an upcoming custom endurance event with multiple timeslots, weather, pit rules, and a discussion thread
    When a manual Event Spotlight announcement is built with custom headline and pitch containing mass-ping tokens
    Then the Event Spotlight embed displays the custom headline, neutralized pitch quote, track, duration, weather, pit rules, timeslots, sorted classes, and How to Sign Up guide
    And the Event Spotlight payload neutralizes everyone, here, and user mentions while staying non-silent
    And the Event Spotlight action buttons include View Event and View Thread links while omitting invalid URLs
    And every generated Discord embed stays within Discord character limits
