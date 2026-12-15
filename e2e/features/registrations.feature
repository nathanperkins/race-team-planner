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
  Scenario: Grouped sidebar organizes navigation into Racing, Community, and Info with My Races
    Given I am signed in as "Alice"
    When I visit "/"
    Then the sidebar displays labeled navigation sections "Racing", "Community", and "Info"
    And the "Racing" sidebar section lists "Home", "Events", and "My Races" linking to my races page
    And the "Community" sidebar section lists "Roster", "Hall of Fame", and "Trophy Room"
    And the "Info" sidebar section includes "Team Expectations" and "Changelog" while keeping profile and sign-out pinned in the footer

  @fixme
  Scenario: Driver Hub header displays member identity and clickable Hall of Fame, Podiums, and Dentistry KPI cards
    Given I am signed in as "Alice"
    When I visit my Driver Hub page
    Then the Driver Hub header displays member identity, iRacing badges when synced, and own-profile context
    And the "Hall of Fame" KPI card displays rolling 1-year rank and verified race count linking to "/hall-of-fame"
    And the "Podiums" KPI card displays podium totals with Gold-Silver-Bronze tier breakdown and double-award count linking to "/trophy-room"
    And the "Dentistry" KPI card displays Dentistry Award totals with Gold-Silver-Bronze tier breakdown, an accessible clean-driving cutoffs tooltip, and a link to "/trophy-room"

  @fixme
  Scenario: Driver Hub offers three streamlined tabs with a distraction-free Upcoming & Recent default view
    Given I am signed in as "Alice"
    When I visit my Driver Hub page
    Then the Driver Hub displays exactly the three tabs "Upcoming & Recent", "Upcoming", and "Completed" without an "All" tab
    And the "Upcoming & Recent" tab is active by default with no filter options box
    And the "Upcoming & Recent" view displays upcoming schedule cards, recent 7-day completed races, and a "View all completed races" link into the "Completed" tab
    When I select the "Upcoming" Driver Hub tab
    Then only upcoming schedule cards grouped into time buckets are displayed with strategy, Discord thread, calendar, and inline controls

  @fixme
  Scenario: Completed tab defaults to Rolling Last 90 Days and groups races newest-first under iRacing Season dividers
    Given I am signed in as "Alice"
    When I visit my Driver Hub page
    And I select the "Completed" Driver Hub tab
    Then the Completed timeframe filter defaults to "Rolling" with "Last 90 Days" selected
    And completed races are ordered newest-first under iRacing Season dividers with per-season race, verified, podium, and dentistry summary counts

  @fixme
  Scenario: Completed tab timeframe and secondary filters update shareable URLs and legacy filter=all maps to Completed All-Time
    Given I am signed in as "Alice"
    When I visit "/users/user_alice/registrations?filter=all"
    Then the "Completed" Driver Hub tab is active with the "All-Time" timeframe selected
    When I switch the Completed timeframe filter across "Rolling", "Year", and "iRacing Season" modes
    Then the Completed race list and shareable URL update for each selected timeframe mode
    When I filter Completed races by source "Spontaneous" and reset with Clear Filters
    Then secondary filters clear and the Completed timeframe resets to "Rolling" with "Last 90 Days" selected

  @fixme
  Scenario: Compact completed cards expand telemetry drawers for all raced outcomes and support Expand all / Collapse all
    Given I am signed in as "Alice"
    When I visit "/users/user_alice/registrations?filter=all"
    Then completed race cards display date, finish tile, car class alias pill, team or Solo Entry, Registered or Spontaneous source indicator, and outcome badges
    When I expand a completed race card for a "Solo Race" or "No Club Teammate" outcome
    Then its inline telemetry drawer displays SOF, laps completed, incidents, clean rate, crew telemetry, registration linkage, and direct action links
    When I use the "Expand all" and "Collapse all" controls on the Completed tab
    Then all visible completed race telemetry drawers open and close together

  @fixme
  Scenario: Driver Hub, grouped sidebar drawer, and expanded telemetry drawers render cleanly on mobile without horizontal overflow
    Given I am using a mobile viewport
    And I am signed in as "Alice"
    When I visit my Driver Hub page
    Then the Driver Hub header, KPI cards, and grouped mobile sidebar drawer render without horizontal overflow
    When I select the "Completed" Driver Hub tab and expand a completed race card
    Then the expanded completed race telemetry drawer renders cleanly on mobile without horizontal overflow
