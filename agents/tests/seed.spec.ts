import { test } from '../../src/fixtures/ui'

test('seed', async ({ ui }) => {
  // The existing fixture performs real authentication and supplies the page objects.
  await ui.assistant.gotoHome()
})
