Feature: Sidebar and application navigation

  Scenario: Signed-out visitors do not see application navigation on the sign-in page
    Given I am signed out
    When I visit the sign-in page
    Then the application navigation sidebar is not visible

  Scenario: Unonboarded members see the Account Setup checklist instead of main navigation
    Given I am signed in as an unonboarded member
    When I visit the Team Expectations page
    Then the sidebar displays the onboarding setup steps instead of main navigation
    And the sidebar footer displays my profile link and "Sign Out" in order without "Admin Panel"

  Scenario: Standard driver sees the primary navigation links and footer without admin access
    Given I am signed in as "Bob"
    When I visit the Home page
    Then the sidebar displays the primary navigation links "Home", "Events", "My Registrations", "Roster", "Hall of Fame", "Trophy Room", "Team Expectations", and "Changelog" in order
    And the sidebar footer displays my profile link and "Sign Out" in order without "Admin Panel"

  Scenario: Admin sees the Admin Panel link in the sidebar footer alongside main navigation
    Given I am signed in as "Alice"
    When I visit the Home page
    Then the sidebar displays the primary navigation links "Home", "Events", "My Registrations", "Roster", "Hall of Fame", "Trophy Room", "Team Expectations", and "Changelog" in order
    And the sidebar footer displays my profile link, "Admin Panel", and "Sign Out" in order

  Scenario: Active-route highlighting follows navigation and ignores another driver's registrations
    Given I am signed in as "Bob"
    When I visit the Home page
    Then the sidebar highlights "Home" as the active navigation link
    When I click the "Events" navigation link
    Then I am on the Events page
    And the sidebar highlights "Events" as the active navigation link
    When I click the "My Registrations" navigation link
    Then I am on my personal registrations page
    And the sidebar highlights "My Registrations" as the active navigation link
    When I visit another member's registrations page
    Then the sidebar does not highlight "My Registrations" as active

  Scenario: Signing out from the sidebar footer ends the session and returns to sign-in
    Given I am signed in as "Bob"
    When I visit the Home page
    And I sign out from the sidebar footer
    Then I am on the sign-in page
    And the application navigation sidebar is not visible

  Scenario: Mobile viewport opens and dismisses the navigation drawer cleanly without horizontal overflow
    Given I am using a mobile viewport
    And I am signed in as "Bob"
    When I visit the Home page
    Then the mobile navigation drawer is closed without horizontal overflow
    When I open the mobile navigation drawer
    Then the mobile navigation drawer is open without horizontal overflow
    When I close the mobile navigation drawer using the close button
    Then the mobile navigation drawer is closed without horizontal overflow
    When I open the mobile navigation drawer
    And I close the mobile navigation drawer using the backdrop
    Then the mobile navigation drawer is closed without horizontal overflow
    When I open the mobile navigation drawer
    And I select "Events" from the mobile navigation drawer
    Then I am on the Events page
    And the mobile navigation drawer is closed without horizontal overflow

  @fixme
  Scenario: Desktop sidebar organizes links into Racing, Community, and Info groups with a pinned footer
    Given I am signed in as "Alice"
    When I visit the Home page
    Then the sidebar displays the "Racing" navigation group with links "Home", "Events", and "Driver Hub" in order
    And the sidebar displays the "Community" navigation group with links "Roster", "Hall of Fame", and "Trophy Room" in order
    And the sidebar displays the "Info" navigation group with "Team Expectations" and "Changelog" in order alongside optional "User Guide" and "Feedback" links when configured
    And the sidebar footer displays my profile link, "Admin Panel", and "Sign Out" in order

  @fixme
  Scenario: Standard driver sees grouped navigation without Admin Panel in the sidebar footer
    Given I am signed in as "Bob"
    When I visit the Home page
    Then the sidebar displays the "Racing" navigation group with links "Home", "Events", and "Driver Hub" in order
    And the sidebar footer displays my profile link and "Sign Out" in order without "Admin Panel"

  @fixme
  Scenario: Clicking Driver Hub opens my Driver Hub, highlights Driver Hub, preserves legacy redirects, and ignores another driver's hub
    Given I am signed in as "Bob"
    When I visit the Home page
    And I click the "Driver Hub" navigation link
    Then I am on my Driver Hub
    And the sidebar highlights "Driver Hub" as the active navigation link
    When I open my legacy registrations link
    Then I am redirected to my Driver Hub
    And the sidebar highlights "Driver Hub" as the active navigation link
    When I open my legacy signups link
    Then I am redirected to my Driver Hub
    And the sidebar highlights "Driver Hub" as the active navigation link
    When I open another member's Driver Hub
    Then the sidebar does not highlight "Driver Hub" as active

  @fixme
  Scenario: Mobile navigation drawer mirrors the Racing, Community, and Info groups with Driver Hub and closes after navigation
    Given I am using a mobile viewport
    And I am signed in as "Bob"
    When I visit the Home page
    And I open the mobile navigation drawer
    Then the mobile navigation drawer displays the "Racing", "Community", and "Info" groups with "Driver Hub" without horizontal overflow
    When I select "Driver Hub" from the mobile navigation drawer
    Then I am on my Driver Hub
    And the mobile navigation drawer is closed without horizontal overflow
