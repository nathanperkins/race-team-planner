Feature: Discord notifications

  Scenario: New events announcement uses detailed per-event embeds sorted by iRacing week for up to 5 events
    Given 3 newly discovered events scheduled across multiple iRacing weeks in unsorted order
    When the new events Discord announcement is built
    Then it produces 3 detailed embeds ordered chronologically by iRacing week, earliest race time, and event name
    And each detailed new event embed includes its iRacing Week label, track, race times, car classes, and event link
    And every generated Discord embed stays within Discord character limits

  Scenario: New events announcement switches to a week-grouped compact digest for more than 5 events
    Given 7 newly discovered events spanning multiple iRacing weeks in unsorted order
    When the new events Discord announcement is built
    Then it produces a compact week-grouped digest embed with bold week headers separated by blank lines
    And the compact digest lists all 7 events in chronological week order with clickable links
    And every generated Discord embed stays within Discord character limits

  Scenario: Large multi-week new events rollout splits across continuation embeds with no orphaned week headers
    Given a large multi-week rollout of 45 newly discovered events
    When the new events Discord announcement is built
    Then it splits across multiple continuation embeds with no orphaned week headers
    And any week spanning an embed boundary repeats its bold header with "(cont.)"
    And all 45 events appear in the digest while staying within Discord character limits

  Scenario: New events announcement handles cross-year season rollovers and unusual or invalid dates gracefully
    Given newly discovered events spanning a cross-year season rollover alongside a pre-anchor date and an invalid date
    When the new events Discord announcement is built
    Then the cross-year rollover sorts chronologically from Season 4 Week 13 into next year's Season 1 Week 1
    And the pre-anchor and invalid-date events are grouped safely under "Other" and "Unscheduled" with no NaN timestamps

  Scenario: Event thread overview includes sporting pit rules when known and omits them when unset
    Given an event thread payload with timeslots, car classes, and assigned teams
    When the event thread overview is built for a known sporting ruleset "NEC" and for an unset sporting ruleset
    Then the known-ruleset event overview includes the sporting pit rules summary alongside track, timeslots, classes, and rosters
    And the unset-ruleset event overview omits the Pit Rules section

  Scenario: Team thread overview includes crew, sporting pit rules when known, and a validated strategy plan link
    Given a team thread payload for crew members with an iRacePlan strategy link and sporting ruleset "IMSA"
    When the team thread overview is built
    Then the team thread embed displays the team crew, car class, race start time, sporting pit rules, and iRacePlan link
    And the team thread action buttons include "View Main Event Thread" and "Open iRacePlan"
    And unsafe or non-iRacePlan strategy URLs are omitted from both the team thread embed and action buttons

  Scenario: Race result announcement celebrates Podium and Dentistry awards with clean rate and links
    Given a verified finished team race result earning both a Gold Podium Trophy and a Gold Dentistry Award
    When the race result Discord announcement is built
    Then the race result embed highlights the finish position, Podium Trophy, Dentistry Award with clean rate, incidents, and sorted drivers
    And the race result action buttons include the official iRacing result, View Event, and View Trophy Room links
    And a disqualified result omits Podium and Dentistry awards and the Trophy Room button

  Scenario: Weekly schedule summary lists upcoming weekend events, timeslots, classes, and registrations
    Given 2 upcoming weekend events where one has registered drivers and one has no registrations yet
    When the weekly schedule Discord summary is built
    Then it produces 2 weekly schedule embeds with sorted race times, sorted car classes, and event links
    And the registered event mentions signed-up drivers while the empty event invites the first registration
    And every generated Discord embed stays within Discord character limits

  Scenario: Registration and onboarding announcements surface class signups, roster changes, and missing team invites
    Given a race registration with same-class drivers, a roster change summary with a dropped driver, and a newly onboarded member missing a required team
    When the registration, roster change, and onboarding Discord announcements are built
    Then the registration embed lists same-class drivers and How to Sign Up instructions
    And the roster change embed summarizes the drop with prior team and remaining timeslots
    And the onboarding embed includes the member's iRacing ID and an admin callout for missing required team invites

  @fixme
  Scenario: Team thread refreshes and posts a silent notification when an upcoming strategy link is added, updated, or cleared
    Given an upcoming race team slot with an existing Discord team thread
    When its iRacePlan strategy link is added, updated, or cleared by an admin or auto-sync
    Then the team thread overview and action buttons are refreshed to reflect the current strategy link
    And a silent strategy link change notification message without everyone or here pings is posted in the team thread
    And unchanged repeat syncs and historical past-race backfills post no team thread notification
