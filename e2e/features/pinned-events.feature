Feature: Pinned Events

  @fixme
  Scenario: Admin pins an upcoming event with an optional note from Event Details without triggering Discord notifications
    Given I am signed in as "Alice"
    When I open Event Details for an upcoming unpinned event and pin it with note "Signups close Jan 12 — need 2 more GT3 drivers"
    Then Event Details displays the "Pinned" state and saved pin note for that event
    And no Discord notifications or thread updates are triggered

  @fixme
  Scenario: Active pinned events appear chronologically on Pit Wall above Next Up with optional notes and Signed up badges
    Given two upcoming events are pinned in non-chronological pin order including one I am registered for and one with an admin note
    And I am signed in as "Alice"
    When I visit "/"
    Then I remain on "/"
    And the "Pinned Events" strip appears above the "Next Up" section on Pit Wall
    And the pinned events appear in chronological start time order with their admin notes, signup counts, ruleset badges, and Event Details links
    And the pinned event I am registered for displays a "Signed up" indicator

  @fixme
  Scenario: Pinned Events section on Events stays visible regardless of active filters while keeping events in their chronological weeks
    Given an upcoming event is pinned with an admin note
    And I am signed in as "Alice"
    When I visit "/events"
    Then the "Pinned Events" section appears above the weekly events schedule with its pin note and Event Details action
    And the pinned event also remains in its chronological week card with a "Pinned" badge
    When I apply an event filter that excludes the pinned event from the weekly schedule
    Then the "Pinned Events" section still displays the pinned event above the filtered results

  @fixme
  Scenario: Dismissing a pinned event hides it across both Pit Wall and Events in the same browser with no restore link
    Given two upcoming events are pinned
    And I am signed in as "Alice"
    When I visit "/"
    And I dismiss the first pinned event from Pit Wall
    Then the dismissed pinned event is hidden from Pit Wall while the other pinned event remains visible
    And no restore dismissed pins control is shown on Pit Wall
    When I visit "/events"
    Then the dismissed pinned event is also hidden from the "Pinned Events" section on "/events" while remaining in its chronological week
    And no restore dismissed pins control is shown on "/events"

  @fixme
  Scenario: Browser dismissal remains keyed to the event even if an admin unpins and re-pins it
    Given an upcoming event is pinned and I have dismissed it in my browser
    And I am signed in as "Alice"
    When an admin unpins that event and later re-pins it
    And I visit "/"
    Then the re-pinned event remains dismissed and hidden from the "Pinned Events" strip in my browser

  @fixme
  Scenario: Completed pinned events are automatically hidden on Pit Wall and Events without clearing stored pin state
    Given a pinned event whose final race end time has passed
    And I am signed in as "Alice"
    When I visit "/"
    Then the completed pinned event is not displayed in the "Pinned Events" strip
    When I visit "/events"
    Then the completed pinned event is not displayed in the "Pinned Events" section
    And the completed event retains its stored pin metadata without destructive cleanup

  @fixme
  Scenario: Admin views, edits the note of, and unpins active pinned events from the Admin Panel
    Given an upcoming event is pinned with an initial admin note
    And I am signed in as "Alice"
    When I visit "/admin"
    Then the Admin Panel lists the active pinned event in the "Pinned Events" overview
    When I update the pin note to "Final stint spots open" from the Admin Panel
    Then the updated pin note appears on Pit Wall and "/events"
    When I visit "/admin"
    And I unpin that event from the Admin Panel
    Then the unpinned event no longer appears in the "Pinned Events" overview or on Pit Wall

  @fixme
  Scenario: Non-admin members cannot see or invoke pin management controls
    Given an upcoming event exists
    And I am signed in as "Bob"
    When I open Event Details for that upcoming event
    Then no pin management control is visible to me
    And direct attempts to pin or unpin an event as a non-admin are rejected

  @fixme
  Scenario: Merging a pinned manual custom event into a synced event carries over pin state without triggering Discord notifications
    Given a pinned manual custom event to be merged into an unpinned synced target event and another pinned manual event to be merged into an already pinned synced target event
    When the admin completes both event merges
    Then the previously unpinned synced target event inherits the source pin state and pin note
    And the already pinned synced target event preserves its own existing pin state and note
    And no Discord notifications or thread updates are triggered

  @fixme
  Scenario: Pinned Events strip renders cleanly on mobile viewports without horizontal overflow
    Given two upcoming events are pinned in non-chronological pin order including one I am registered for and one with an admin note
    And I am using a mobile viewport
    And I am signed in as "Alice"
    When I visit "/"
    Then I remain on "/"
    And the "Pinned Events" strip renders cleanly on mobile without horizontal overflow
