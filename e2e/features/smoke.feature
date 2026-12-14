Feature: Core navigation smoke checks

  Scenario: Signed-out visitor is redirected to the login page
    Given I am signed out
    When I visit "/events"
    Then I am redirected to "/login"

  Scenario: Signed-in member can visit upcoming events and the Trophy Room
    Given I am signed in as "Alice"
    When I visit "/events"
    Then I see the heading "Upcoming Events"
    When I visit "/trophy-room"
    Then I see the heading "Trophy Room"
