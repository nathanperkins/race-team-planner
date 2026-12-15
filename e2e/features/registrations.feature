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
