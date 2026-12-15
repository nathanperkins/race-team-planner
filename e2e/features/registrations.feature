Feature: My Registrations page

  Scenario: Signed-out visitors are redirected to sign in
    Given I am signed out
    When I visit "/users/user_alice/registrations"
    Then I am redirected to "/login"

  Scenario: Users who have not completed onboarding cannot bypass the onboarding tunnel on registrations
    Given I am signed in as an unonboarded member
    When I visit "/users/user_alice/registrations"
    Then I am redirected to "/expectations"

  Scenario: Legacy signups URL redirects to the member's registrations page
    Given I am signed in as "Alice"
    When I visit "/users/user_alice/signups"
    Then I am redirected to "/users/user_alice/registrations"
    And I see the heading "My Registrations"

  Scenario: Default Upcoming & Recent view shows upcoming signups, overlap warnings, inline controls, and recent 7-day outcomes
    Given I am signed in as "Alice"
    When I visit my registrations page
    Then I see the heading "My Registrations"
    And the "Upcoming & Recent" timeframe preset is active
    And the registration summary count matches the visible registration rows
    And the registration row for "[MOCK] Sebring 12hr" shows a schedule overlap warning and locked team assignment controls
    And the registration row for "[MOCK] Atlanta 6hr Endurance" shows a schedule overlap warning and editable upcoming controls
    And the registration row for "[MOCK] Watkins Glen Sprint" does not show a schedule overlap warning
    And the registration row for "[MOCK] Suzuka 4hr" displays a "Pending Sync" badge
    And the older completed race "[MOCK] Bathurst 12hr" is not shown in the registration list

  Scenario: Completed view displays synced outcome badges, official results, collapsed backup timeslots, and spontaneous runs
    Given I am signed in as "Alice"
    When I visit my registrations page
    And I select the "Completed" timeframe preset
    Then the URL reflects the "completed" timeframe filter
    And the registrations page includes a "Hall of Fame" link to "/hall-of-fame"
    And completed entries display outcome badges for "Verified Result", "Solo Race", "No Club Teammate", "Did Not Race", and "Pending Sync"
    And synced iRacing results include an external "iRacing Result" link
    And the backup summary chip reports "1 backup timeslot collapsed"
    And the registration row for "[MOCK] Bathurst 12hr" displays "+1 backup timeslot collapsed" with a "Verified Result" badge
    And the spontaneous verified result "[MOCK] Fuji 4hr Hosted Invitational" appears with a "Verified Result" badge and "iRacing Result" link

  Scenario: Shareable filters narrow registrations by outcome, car class, team, and search and reset cleanly
    Given I am signed in as "Alice"
    When I visit "/users/user_alice/registrations?filter=all"
    And I filter registrations by outcome "Verified Team", car class "GTP", and team "Blue Motorsports"
    Then the URL preserves the active registration filters
    And every visible registration row matches car class "GTP", team "Blue Motorsports", and badge "Verified Result"
    When I search registrations for "Nonexistent Track XYZ"
    Then I see the empty filter message "No registrations match the current filters."
    When I clear the registration filters
    Then the secondary registration filters are cleared while remaining on the "All" timeframe

  Scenario: Upcoming preset hides completed entries and disables outcome filtering
    Given I am signed in as "Alice"
    When I visit my registrations page
    And I select the "Upcoming" timeframe preset
    Then the URL reflects the "upcoming" timeframe filter
    And the registration outcome filter is disabled
    And only upcoming registrations are listed

  Scenario: Regular member views another member's registrations page in read-only mode
    Given I am signed in as "Bob"
    When I visit "/users/user_alice/registrations?filter=upcoming"
    Then I see the heading "Mock Alice (AI)'s Registrations"
    And the registration list is read-only without edit, drop, or calendar actions

  Scenario: Member with no registrations sees the empty state and disabled filter dropdowns
    Given I am signed in as a member with no upcoming signups
    When I visit my registrations page
    Then I see the heading "My Registrations"
    And I see the empty registrations message "No registrations found for E2E No Signups Member."
    And the outcome, car class, and team registration filters are disabled

  Scenario: My Registrations renders cleanly on mobile viewports
    Given I am using a mobile viewport
    And I am signed in as "Alice"
    When I visit my registrations page
    Then the registrations page is visible without horizontal overflow

  @fixme
  Scenario: Legacy registrations and signups bookmarks redirect permanently to the canonical Driver Hub while preserving filters
    Given I am signed in as "Alice"
    When I open my legacy registrations bookmark with an upcoming filter
    Then I am permanently redirected to my canonical Driver Hub on the "Scheduled" tab
    When I open my legacy signups bookmark
    Then I am permanently redirected to my canonical Driver Hub with the "Driver Hub" heading

  @fixme
  Scenario: Driver Hub header displays member identity and clickable Hall of Fame, Podiums, and Dentistry KPI cards
    Given I am signed in as "Alice"
    When I open my Driver Hub
    Then the Driver Hub header displays my identity, synced iRacing badges when available, and own-hub context
    And the "Hall of Fame" KPI card displays my rolling 1-year rank and verified race count and links to the Hall of Fame
    And the "Podiums" KPI card displays my podium totals with Gold-Silver-Bronze tier breakdown and double-award count and links to my awards in the Trophy Room
    And the "Dentistry" KPI card displays my Dentistry Award totals with Gold-Silver-Bronze tier breakdown, an accessible tooltip explaining the clean-driving cutoffs, and a link to my Dentistry Awards in the Trophy Room

  @fixme
  Scenario: Driver Hub offers three streamlined tabs with filter-free Upcoming & Recent (±14 days) and Scheduled views
    Given I am signed in as "Alice"
    When I open my Driver Hub
    Then the Driver Hub offers only the "Upcoming & Recent", "Scheduled", and "Completed" tabs without an "All" tab
    And the "Upcoming & Recent" tab is active by default with no filter options box
    And the "Upcoming & Recent" tab displays upcoming races starting within the next 14 days ordered soonest-first, recent completed races from the past 14 days ordered newest-first, and a link to view all completed races
    When I switch to the "Scheduled" Driver Hub tab
    Then all of my scheduled upcoming races regardless of how far ahead are displayed soonest-first with no filter options box under season or date dividers with status pills

  @fixme
  Scenario: Upcoming Driver Hub cards surface overlap warnings and distinguish unlocked self-service controls from locked team-assigned controls
    Given I am signed in as "Alice"
    When I open my Driver Hub on the "Scheduled" tab
    Then overlapping upcoming races display schedule overlap warnings while exact back-to-back races are not flagged
    And unlocked upcoming cards allow editing car class or timeslot, exporting to calendar, and dropping with confirmation
    And team-assigned upcoming cards lock car class and timeslot edits with guidance, include available strategy and Discord thread links, and require a team-assignment warning confirmation before dropping

  @fixme
  Scenario: Upcoming Driver Hub cards warn about missing iRacing team membership, license disqualification, and Safety Rating close to demotion
    Given I have upcoming races with missing iRacing team membership, an insufficient license class, and an exact required license class with Safety Rating below 1.50
    And I am signed in as "Alice"
    When I open my Driver Hub on the "Scheduled" tab
    Then the affected upcoming cards display actionable readiness warnings for missing iRacing team membership, not qualified by license, and close to losing the required license
    When another club member views my Driver Hub
    Then the same pre-race readiness warnings remain visible on the read-only teammate view

  @fixme
  Scenario: Viewing another member's Driver Hub is strictly read-only for both regular members and club admins
    Given I am signed in as "Bob"
    When I open "Alice"'s Driver Hub
    Then the Driver Hub displays a teammate heading and read-only indicator without inline edit, drop, or calendar actions
    Given I am signed in as "Alice"
    When I open "Bob"'s Driver Hub as a club admin
    Then the Driver Hub remains strictly read-only without inline edit, drop, or calendar actions

  @fixme
  Scenario: Completed tab defaults to Rolling Last 90 Days under iRacing Season dividers and supports timeframe modes, secondary filters, and Clear Filters reset
    Given I am signed in as "Alice"
    When I open my Driver Hub on the "Completed" tab
    Then the Completed timeframe filter defaults to "Rolling" with "Last 90 Days" selected
    And completed races are ordered newest-first under iRacing Season dividers with per-season race, verified, podium, and dentistry summary counts
    When I switch the Completed timeframe across "All-Time", "Year", and "iRacing Season" modes
    Then the visible completed races and shareable view state update for each timeframe mode
    When I open my Driver Hub using a legacy all-registrations bookmark
    Then the "Completed" tab opens with the "All-Time" timeframe selected
    When I narrow completed races by search, source, outcome, car class, or team and clear the filters
    Then all secondary filters clear and the Completed timeframe resets to "Rolling" with "Last 90 Days" selected

  @fixme
  Scenario: Compact completed cards expand inline telemetry drawers for all raced outcomes and support Expand all and Collapse all
    Given I am signed in as "Alice"
    When I open my Driver Hub on the "Completed" tab with the "All-Time" timeframe
    Then completed race cards display date, finish tile, track, aliased car class pill, team or Solo Entry, Registered or Spontaneous source indicator, outcome and award badges, and collapsed backup slot indicators when applicable
    When I expand a completed card for a "Solo Race" or "No Club Teammate" outcome
    Then its inline telemetry drawer displays Strength of Field, laps completed, incidents, clean rate, crew telemetry, registration linkage, and relevant event, official result, or Trophy Room links
    When I toggle "Expand all" and "Collapse all" on the Completed tab
    Then all visible completed race telemetry drawers expand and collapse together

  @fixme
  Scenario: Driver Hub and expanded telemetry drawers render cleanly on mobile viewports without horizontal overflow
    Given I am using a mobile viewport
    And I am signed in as "Alice"
    When I open my Driver Hub
    Then the Driver Hub header, KPI cards, and tab layout render cleanly without horizontal overflow
    When I switch to the "Completed" Driver Hub tab and expand a completed race card
    Then the expanded completed race telemetry drawer renders cleanly without horizontal overflow
