Feature: Pinned Events

  Scenario: Admin pins an upcoming event with an optional note from Event Details
    Given I am signed in as "Alice"
    When I open Event Details for an upcoming unpinned event and pin it with note "Signups close Jan 12 — need 2 more GT3 drivers"
    Then Event Details displays the "Pinned" state and saved pin note for that event

  Scenario: Active pinned events appear chronologically on Pit Wall above Next Up with optional notes and Signed up badges
    Given two upcoming events are pinned in non-chronological pin order including one I am registered for and one with an admin note
    And I am signed in as "Alice"
    When I visit "/"
    Then the "Pinned Events" strip appears above the "Next Up" section on Pit Wall
    And the pinned events appear in chronological start time order with their admin notes, signup counts, ruleset badges, and Event Details links
    And the pinned event I am registered for displays a "Signed up" indicator

  Scenario: Pinned Events section on Events stays visible regardless of active filters while keeping events in their chronological weeks
    Given an upcoming event is pinned with an admin note
    And I am signed in as "Alice"
    When I visit "/events"
    Then the pinned event appears in its chronological week card with a "Pinned" badge
    When I apply an event filter that excludes the pinned event from the weekly schedule
    Then the "Pinned Events" section displays the pinned event with its pin note and Event Details action above the filtered results

  Scenario: Dismissing a pinned event hides it across both Pit Wall and Events in the same browser
    Given two upcoming events are pinned
    And I am signed in as "Alice"
    When I visit "/"
    And I dismiss the first pinned event from Pit Wall
    Then the dismissed pinned event is hidden from Pit Wall while the other pinned event remains visible
    When I visit "/events"
    Then the dismissed pinned event is also hidden from the "Pinned Events" section on "/events" while remaining in its chronological week

  Scenario: Browser dismissal remains keyed to the event even if an admin unpins and re-pins it
    Given I am signed in as "Alice"
    And an upcoming event is pinned and I have dismissed it in my browser
    When an admin unpins that event and later re-pins it
    And I visit "/"
    Then the re-pinned event remains dismissed and hidden from the "Pinned Events" strip in my browser

  Scenario: Completed pinned events are automatically hidden on Pit Wall and Events without clearing stored pin state
    Given a pinned event whose final race end time has passed
    And I am signed in as "Alice"
    When I visit "/"
    Then the completed pinned event is not displayed in the "Pinned Events" strip
    When I visit "/events"
    Then the completed pinned event is not displayed in the "Pinned Events" section
    And the completed event retains its stored pin metadata without destructive cleanup

  Scenario: Admin views, edits the note of, and unpins an active pinned event from the Admin Panel
    Given an upcoming event is pinned with an initial admin note
    And I am signed in as "Alice"
    When I visit "/admin"
    Then the Admin Panel lists the active pinned event in the "Pinned Events" overview
    When I update the pin note to "Final stint spots open" from the Admin Panel
    Then the Admin Panel shows the updated pin note "Final stint spots open" for that event
    When I unpin that event from the Admin Panel
    Then the unpinned event no longer appears in the "Pinned Events" overview or on Pit Wall

  Scenario: Non-admin members do not see pin controls in Event Details
    Given an upcoming event exists
    And I am signed in as "Bob"
    When I open Event Details for that upcoming event
    Then no pin management control is visible to me

  Scenario: Non-admin pin management requests are rejected
    Given an upcoming event exists
    When a non-admin member attempts to pin, update the pin note of, or unpin that event
    Then the pin management request is rejected without modifying the event

  Scenario: Merging a pinned manual event into an unpinned synced event carries over pin state and note
    Given a pinned manual custom event with an admin note and an unpinned synced target event
    When an admin merges the pinned manual event into the unpinned synced target event
    Then the synced target event inherits the source pin state and pin note

  Scenario: Merging a pinned manual event into an already pinned synced event preserves the target pin
    Given a pinned manual custom event and an already pinned synced target event with its own note
    When an admin merges the pinned manual event into the already pinned synced target event
    Then the synced target event preserves its own existing pin state and note

  Scenario: Pinning, editing, unpinning, and merging pinned events trigger no Discord notifications
    Given an upcoming event and a pinned manual custom event ready to merge into a synced target event
    When an admin pins, updates the pin note of, unpins, or merges a pinned event
    Then no Discord notifications or thread updates are triggered

  Scenario: Pinned Events strip renders cleanly on mobile viewports without horizontal overflow
    Given two upcoming events are pinned
    And I am using a mobile viewport
    And I am signed in as "Alice"
    When I visit "/"
    Then the "Pinned Events" strip renders cleanly on mobile without horizontal overflow

  Scenario: Active pinned events appear inside Upcoming & Recent on my own Driver Hub and are hidden on Scheduled and Completed tabs
    Given two upcoming events are pinned in non-chronological pin order including one I am registered for and one with an admin note
    And I am signed in as "Alice"
    When I open my Driver Hub
    Then the "Pinned Events" strip appears above the "Upcoming schedule" section on my Driver Hub
    And the pinned events appear in chronological start time order with their admin notes, signup counts, ruleset badges, and Event Details links
    And the pinned event I am registered for displays a "Signed up" indicator
    When I switch to the "Scheduled" Driver Hub tab
    Then the "Pinned Events" strip is not displayed on the Driver Hub
    When I switch to the "Completed" Driver Hub tab
    Then the "Pinned Events" strip is not displayed on the Driver Hub

  Scenario: Dismissing a pinned event on Driver Hub hides it across Pit Wall and Events and omits the strip when all pins are dismissed
    Given two upcoming events are pinned
    And I am signed in as "Alice"
    When I open my Driver Hub
    And I dismiss the first pinned event from my Driver Hub
    Then the dismissed pinned event is hidden from my Driver Hub while the other pinned event remains visible
    When I visit "/"
    Then the dismissed pinned event is hidden from Pit Wall while the other pinned event remains visible
    When I visit "/events"
    Then the dismissed pinned event is also hidden from the "Pinned Events" section on "/events" while remaining in its chronological week
    When I dismiss the remaining pinned event from Pit Wall
    And I open my Driver Hub
    Then the "Pinned Events" strip is not displayed on the Driver Hub

  Scenario: Active pinned events are omitted when viewing a teammate's Driver Hub
    Given two upcoming events are pinned
    And I am signed in as "Alice"
    When I view teammate "Bob"'s Driver Hub
    Then the "Pinned Events" strip is not displayed on the Driver Hub

  Scenario: Pinned Events strip renders cleanly on Driver Hub on mobile viewports without horizontal overflow
    Given two upcoming events are pinned
    And I am using a mobile viewport
    And I am signed in as "Alice"
    When I open my Driver Hub
    Then the "Pinned Events" strip renders cleanly on mobile without horizontal overflow

  Scenario: Admin opts into a Discord Event Spotlight while saving a pin and retains pin state if delivery fails
    Given an upcoming event exists ready for opt-in Discord spotlighting
    When an admin pins the event and opts into a Discord Event Spotlight with discussion thread creation
    Then the event is pinned, the discussion thread is linked, and Discord Spotlight metadata records the announcing admin
    When Discord delivery fails during an opt-in Event Spotlight request on another upcoming event
    Then the pin and note are still saved while reporting the Spotlight failure without updating announcement metadata

  Scenario: Unpinning and merging preserve prior Event Spotlight history without triggering unsolicited Discord posts
    Given a spotlighted upcoming event and a spotlighted manual custom event ready to merge into a synced event
    When an admin unpins the spotlighted upcoming event
    Then the event clears pinned state while retaining its last Discord Spotlight metadata
    When an admin merges the spotlighted manual custom event into the synced target event
    Then the synced target event inherits the newest Event Spotlight metadata without triggering Discord calls

  Scenario: Admin announces an upcoming event standalone without pinning and respects access, completion, and concurrency guards
    Given an upcoming unpinned event and a completed event exist for standalone Discord spotlighting
    When an admin sends a standalone Discord Event Spotlight without pinning
    Then the announcement succeeds and records Spotlight metadata while leaving pinned state null
    And standalone announcements reject non-admins, reject completed events, and share the per-event concurrency lock with pin announcements
