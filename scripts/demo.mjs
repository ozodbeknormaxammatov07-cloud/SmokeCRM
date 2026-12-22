import { sandbox, origin } from '../tests/sandbox.mjs'

// A disposable window for manual testing. There is no listening server.
const { browser, page, db } = await sandbox(false)
try {
  await page.goto(origin)
  await page.locator('input[type=email]').fill('shop@example.invalid')
  await page.locator('input[type=password]').fill('test-password')
  await page.getByRole('button', {name:'Kirish', exact:true}).click()
  await page.getByText('Birinchi administrator').first().waitFor()
  console.log('Offline demo. Use invented staff details only. Close the tab to discard all records.')
  await page.waitForEvent('close', {timeout:0})
} finally {
  db.close()
  await browser.close()
}
