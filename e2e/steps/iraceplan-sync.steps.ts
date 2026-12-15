import { createBdd } from 'playwright-bdd'

const { Given, When, Then } = createBdd()

const PENDING_IMPLEMENTATION = 'Pending implementation (#417)'

function pending(detail?: string): never {
  throw new Error(detail ? `${PENDING_IMPLEMENTATION}: ${detail}` : PENDING_IMPLEMENTATION)
}

Given(
  'an upcoming race team slot without an iRacePlan strategy link and an existing Discord team thread',
  async () => {
    pending()
  }
)

Given(
  'iRacePlan has a matching team planning for the same iRacing team, timeslot window, and track',
  async () => {
    pending()
  }
)

Given(
  'an upcoming race team slot with a manually entered iRacePlan strategy link and an existing Discord team thread',
  async () => {
    pending()
  }
)

Given(
  'iRacePlan has a different matching team planning for that same team, timeslot window, and track',
  async () => {
    pending()
  }
)

Given(
  'an upcoming race team slot already linked to its matching iRacePlan strategy plan',
  async () => {
    pending()
  }
)

Given('an upcoming race team slot without an iRacePlan strategy link', async () => {
  pending()
})

Given(
  'iRacePlan returns only a solo planning alongside team plannings with mismatched team, track, or timeslot',
  async () => {
    pending()
  }
)

Given(
  'iRacePlan returns multiple conflicting team plannings that remain ambiguous for that team, timeslot window, track, and event name',
  async () => {
    pending()
  }
)

Given('the iRacePlan integration is not configured', async () => {
  pending()
})

Given(
  'an upcoming race team slot with an existing strategy link and another slot without a link',
  async () => {
    pending()
  }
)

Given(
  'the iRacePlan integration is configured but the external service fails or is rate-limited',
  async () => {
    pending()
  }
)

Given(
  'completed past race team slots including missing links and an existing manually entered link',
  async () => {
    pending()
  }
)

Given(
  'iRacePlan history contains a matching planning with a configured strategy and an empty post-race planning shell',
  async () => {
    pending()
  }
)

Given('iRacePlan auto-sync is enabled for upcoming teams', async () => {
  pending()
})

Given('iRacePlan auto-sync is disabled for upcoming teams', async () => {
  pending()
})

When('iRacePlan strategy link sync runs for upcoming races', async () => {
  pending()
})

When('iRacePlan strategy link sync runs again for upcoming races', async () => {
  pending()
})

When('the one-time historical iRacePlan backfill runs', async () => {
  pending()
})

When('I open the team strategy link editor on an upcoming event', async () => {
  pending()
})

Then(
  'the race team slot is linked to the validated {string} strategy URL',
  async ({ $testInfo }, expectedUrl: string) => {
    pending(`${$testInfo.title} (${expectedUrl})`)
  }
)

Then(
  'a Discord team thread overview refresh and one-time silent discovery message are queued for that race team slot',
  async () => {
    pending()
  }
)

Then('the race team slot keeps its manually entered strategy link unchanged', async () => {
  pending()
})

Then('no Discord team thread refresh or discovery message is queued', async () => {
  pending()
})

Then('no race team strategy links are modified', async () => {
  pending()
})

Then('the race team slot remains without a strategy link', async () => {
  pending()
})

Then('the sync completes as a clean silent no-op with no errors or alerts', async () => {
  pending()
})

Then(
  'the sync failure is visibly recorded for admin sync status, manual sync feedback, and sustained failure alerting',
  async () => {
    pending()
  }
)

Then('event sync and results sync are not aborted', async () => {
  pending()
})

Then('only the unlinked past team slot with a strategy-bearing planning is populated', async () => {
  pending()
})

Then(
  'empty post-race planning shells and existing manually entered links are left untouched',
  async () => {
    pending()
  }
)

Then('zero Discord team thread updates or discovery messages are queued', async () => {
  pending()
})

Then(
  'I see the iRacePlan auto-sync callout explaining that links sync automatically and manual entries are preserved',
  async () => {
    pending()
  }
)

Then('I do not see the iRacePlan auto-sync callout', async () => {
  pending()
})

Then('I can enter and save a manual iRacePlan strategy link', async () => {
  pending()
})
