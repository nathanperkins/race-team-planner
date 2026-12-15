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
  'a pinned manual custom event to be merged into an unpinned synced target event and another pinned manual event to be merged into an already pinned synced target event',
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

When('the admin completes both event merges', async () => {
  pending()
})

Then(
  'Event Details displays the {string} state and saved pin note for that event',
  async ({ $testInfo }, stateLabel: string) => {
    pending(`${$testInfo.title} (${stateLabel})`)
  }
)

Then('no Discord notifications or thread updates are triggered', async () => {
  pending()
})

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
  'the {string} section appears above the weekly events schedule with its pin note and Event Details action',
  async ({ $testInfo }, sectionName: string) => {
    pending(`${$testInfo.title} (${sectionName})`)
  }
)

Then(
  'the pinned event also remains in its chronological week card with a {string} badge',
  async ({ $testInfo }, badgeLabel: string) => {
    pending(`${$testInfo.title} (${badgeLabel})`)
  }
)

Then(
  'the {string} section still displays the pinned event above the filtered results',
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

Then('no restore dismissed pins control is shown on Pit Wall', async () => {
  pending()
})

Then(
  'the dismissed pinned event is also hidden from the {string} section on {string} while remaining in its chronological week',
  async ({ $testInfo }, sectionName: string, path: string) => {
    pending(`${$testInfo.title} (${sectionName}, ${path})`)
  }
)

Then(
  'no restore dismissed pins control is shown on {string}',
  async ({ $testInfo }, path: string) => {
    pending(`${$testInfo.title} (${path})`)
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
  'the updated pin note appears on Pit Wall and {string}',
  async ({ $testInfo }, path: string) => {
    pending(`${$testInfo.title} (${path})`)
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

Then('direct attempts to pin or unpin an event as a non-admin are rejected', async () => {
  pending()
})

Then(
  'the previously unpinned synced target event inherits the source pin state and pin note',
  async () => {
    pending()
  }
)

Then(
  'the already pinned synced target event preserves its own existing pin state and note',
  async () => {
    pending()
  }
)

Then(
  'the {string} strip renders cleanly on mobile without horizontal overflow',
  async ({ $testInfo }, stripName: string) => {
    pending(`${$testInfo.title} (${stripName})`)
  }
)
