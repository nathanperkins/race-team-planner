import { createBdd } from 'playwright-bdd'

const { Given, When, Then } = createBdd()

const PENDING_IMPLEMENTATION = 'Pending implementation (#521)'

function pending(detail?: string): never {
  throw new Error(detail ? `${PENDING_IMPLEMENTATION}: ${detail}` : PENDING_IMPLEMENTATION)
}

Given(
  'two upcoming events are pinned in non-chronological pin order including one I am registered for and one with an admin note',
  async () => {
    pending()
  }
)

Given('an upcoming event is pinned with an admin note', async () => {
  pending()
})

Given('two upcoming events are pinned', async () => {
  pending()
})

Given('an upcoming event is pinned and I have dismissed it in my browser', async () => {
  pending()
})

Given('a pinned event whose final race end time has passed', async () => {
  pending()
})

Given('an upcoming event is pinned with an initial admin note', async () => {
  pending()
})

Given('an upcoming event exists', async () => {
  pending()
})

Given(
  'a pinned manual custom event with an admin note and an unpinned synced target event',
  async () => {
    pending()
  }
)

Given(
  'a pinned manual custom event and an already pinned synced target event with its own note',
  async () => {
    pending()
  }
)

Given(
  'an upcoming event and a pinned manual custom event ready to merge into a synced target event',
  async () => {
    pending()
  }
)

When(
  'I open Event Details for an upcoming unpinned event and pin it with note {string}',
  async ({ $testInfo }, note: string) => {
    pending(`${$testInfo.title} (${note})`)
  }
)

When(
  'I apply an event filter that excludes the pinned event from the weekly schedule',
  async () => {
    pending()
  }
)

When('I dismiss the first pinned event from Pit Wall', async () => {
  pending()
})

When('an admin unpins that event and later re-pins it', async () => {
  pending()
})

When(
  'I update the pin note to {string} from the Admin Panel',
  async ({ $testInfo }, updatedNote: string) => {
    pending(`${$testInfo.title} (${updatedNote})`)
  }
)

When('I unpin that event from the Admin Panel', async () => {
  pending()
})

When('I open Event Details for that upcoming event', async () => {
  pending()
})

When(
  'a non-admin member attempts to pin, update the pin note of, or unpin that event',
  async () => {
    pending()
  }
)

When('an admin merges the pinned manual event into the unpinned synced target event', async () => {
  pending()
})

When(
  'an admin merges the pinned manual event into the already pinned synced target event',
  async () => {
    pending()
  }
)

When('an admin pins, updates the pin note of, unpins, or merges a pinned event', async () => {
  pending()
})

Then(
  'Event Details displays the {string} state and saved pin note for that event',
  async ({ $testInfo }, stateLabel: string) => {
    pending(`${$testInfo.title} (${stateLabel})`)
  }
)

Then(
  'the {string} strip appears above the {string} section on Pit Wall',
  async ({ $testInfo }, pinnedSection: string, nextUpSection: string) => {
    pending(`${$testInfo.title} (${pinnedSection}, ${nextUpSection})`)
  }
)

Then(
  'the pinned events appear in chronological start time order with their admin notes, signup counts, ruleset badges, and Event Details links',
  async () => {
    pending()
  }
)

Then(
  'the pinned event I am registered for displays a {string} indicator',
  async ({ $testInfo }, label: string) => {
    pending(`${$testInfo.title} (${label})`)
  }
)

Then(
  'the pinned event appears in its chronological week card with a {string} badge',
  async ({ $testInfo }, badgeLabel: string) => {
    pending(`${$testInfo.title} (${badgeLabel})`)
  }
)

Then(
  'the {string} section displays the pinned event with its pin note and Event Details action above the filtered results',
  async ({ $testInfo }, sectionName: string) => {
    pending(`${$testInfo.title} (${sectionName})`)
  }
)

Then(
  'the dismissed pinned event is hidden from Pit Wall while the other pinned event remains visible',
  async () => {
    pending()
  }
)

Then(
  'the dismissed pinned event is also hidden from the {string} section on {string} while remaining in its chronological week',
  async ({ $testInfo }, sectionName: string, path: string) => {
    pending(`${$testInfo.title} (${sectionName}, ${path})`)
  }
)

Then(
  'the re-pinned event remains dismissed and hidden from the {string} strip in my browser',
  async ({ $testInfo }, stripName: string) => {
    pending(`${$testInfo.title} (${stripName})`)
  }
)

Then(
  'the completed pinned event is not displayed in the {string} strip',
  async ({ $testInfo }, stripName: string) => {
    pending(`${$testInfo.title} (${stripName})`)
  }
)

Then(
  'the completed pinned event is not displayed in the {string} section',
  async ({ $testInfo }, sectionName: string) => {
    pending(`${$testInfo.title} (${sectionName})`)
  }
)

Then(
  'the completed event retains its stored pin metadata without destructive cleanup',
  async () => {
    pending()
  }
)

Then(
  'the Admin Panel lists the active pinned event in the {string} overview',
  async ({ $testInfo }, overviewName: string) => {
    pending(`${$testInfo.title} (${overviewName})`)
  }
)

Then(
  'the Admin Panel shows the updated pin note {string} for that event',
  async ({ $testInfo }, note: string) => {
    pending(`${$testInfo.title} (${note})`)
  }
)

Then(
  'the unpinned event no longer appears in the {string} overview or on Pit Wall',
  async ({ $testInfo }, overviewName: string) => {
    pending(`${$testInfo.title} (${overviewName})`)
  }
)

Then('no pin management control is visible to me', async () => {
  pending()
})

Then('the pin management request is rejected without modifying the event', async () => {
  pending()
})

Then('the synced target event inherits the source pin state and pin note', async () => {
  pending()
})

Then('the synced target event preserves its own existing pin state and note', async () => {
  pending()
})

Then('no Discord notifications or thread updates are triggered', async () => {
  pending()
})

Then(
  'the {string} strip renders cleanly on mobile without horizontal overflow',
  async ({ $testInfo }, stripName: string) => {
    pending(`${$testInfo.title} (${stripName})`)
  }
)
