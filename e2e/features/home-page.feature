Feature: Pit Wall Home page

  Scenario: Signed-out visitors are redirected to sign in
    Given I am signed out
    When I visit "/"
    Then I am redirected to "/login"

  Scenario: Users who have not completed onboarding cannot bypass the onboarding tunnel on "/"
    Given I am signed in as an unonboarded member
    When I visit "/"
    Then I am redirected to "/expectations"

  Scenario: Member with upcoming signups sees their Next Up hero and dashboard cards
    Given I am signed in as "Alice"
    When I visit "/"
    Then I remain on "/"
    And the sidebar highlights "Home" above "Events"
    And the "Next Up" section features my soonest upcoming race "[MOCK] Sebring 12hr"
    And the "Your Schedule" section lists up to 3 upcoming signups with status indicators
    And the "Open Signups" section lists up to 4 upcoming community events
    And the "Latest Team Honors" section displays up to 3 recent trophy finishes and the Hall of Fame standing

  Scenario: Member with no upcoming signups sees the empty-schedule hero and next community race
    Given I am signed in as a member with no upcoming signups
    When I visit "/"
    Then I remain on "/"
    And the "Next Up" section shows the empty schedule message "No upcoming races on your schedule"
    And the "Next Up" section includes a "Browse Upcoming Events" link to "/events"
    And the "Next Up" section previews the next upcoming community event
    And the "Your Schedule" section includes an "Explore open events" link to "/events"
    And the "Your Schedule" section includes a "View past registrations" link to my registrations

  Scenario: Member sees helpful empty state when no upcoming community events are scheduled
    Given I am signed in as a member with no upcoming signups
    And there are no upcoming community events scheduled
    When I visit "/"
    Then I remain on "/"
    And the "Next Up" section shows the empty schedule message "No upcoming races on your schedule"
    And the "Next Up" section includes a "Browse Upcoming Events" link to "/events"
    And the "Next Up" section does not show a next community event preview
    And the "Open Signups" section shows the empty message "No upcoming community events are posted yet"
    And the "Open Signups" section includes a "Browse Events" link to "/events"

  Scenario: Member sees helpful empty state when no verified team trophies exist yet
    Given I am signed in as a member with no upcoming signups
    And there are no verified team trophies recorded
    When I visit "/"
    Then I remain on "/"
    And the "Latest Team Honors" section shows the empty message "No verified team trophies yet"
    And the "Latest Team Honors" section includes a "Visit the Trophy Room" link to "/trophy-room"
    And the "Latest Team Honors" section invites me to join a team race to rank

  Scenario: Clicking a recent honor deep-links straight into the Trophy Room inspect modal
    Given I am signed in as "Alice"
    When I visit "/"
    And I open the first recent honor from the "Latest Team Honors" section
    Then I am navigated to a Trophy Room deep link
    And the Trophy Room inspect modal is visible

  Scenario: Home page renders cleanly on mobile viewports
    Given I am using a mobile viewport
    And I am signed in as "Alice"
    When I visit "/"
    Then I remain on "/"
    And the Home dashboard sections are visible without horizontal overflow
