/** A client's day on a phone: everything is within reach of a thumb, and the main journeys work. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { expectToFit } from './fits';
import { client, create, dashboard, invite, NS, owner, PASSWORD, records, signIn } from './world';

for (const width of [360, 390])
  test(`every screen fits at ${String(width)} px`, async ({ page, request }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/sign-in');
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
    await expectToFit(page, 'sign in');

    const vincent = await owner(request);
    const amina = await client(request, vincent);
    const made = await records(request, amina);
    const today = await dashboard(request, vincent);
    await signIn(page, amina);
    const at = `/w/${amina.workspace}`;
    const screens: readonly (readonly [string, string])[] = [
      ['', 'Companies'],
      [`/o/${NS}.invoice`, 'Invoices'],
      [`/o/${NS}.ticket`, 'Tickets'],
      [`/o/${NS}.invoice/${made.invoice.id}`, 'INV-2026-000417'],
      [`/o/${NS}.quote/${made.quote.id}`, 'Q-2026-0042'],
      [`/o/${NS}.person/${made.customer.id}`, 'Wanjikũ Nyambura Kamau-Ochieng'],
      [`/o/${NS}.ticket/${made.ticket.id}`, 'Generator returned with a broken fuel cap and no cable'],
      ['/approvals', 'Approvals'],
      ['/reports', 'Reports'],
      ['/r/custom.invoices', 'Money coming in'],
      [`/d/${today}`, 'Today'],
      ['/profile', 'Amina Otieno'],
    ];
    for (const [path, heading] of screens) {
      await page.goto(at + path);
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
      await expectToFit(page, heading);
    }

    await page.goto(`${at}/o/${NS}.invoice/${made.invoice.id}`);
    await page.getByRole('tab', { name: 'Lines' }).tap();
    await page.getByRole('button', { name: /^Change line Tent/ }).tap();
    await expectToFit(page, 'changing a line');
    await page.goto(`${at}/o/${NS}.invoice`);
    await page.getByRole('button', { name: 'Open navigation' }).tap();
    await expect(page.getByRole('dialog').getByRole('link', { name: 'Approvals' })).toBeVisible();
    await expectToFit(page, 'the menu');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'New invoice' }).tap();
    await expect(page.getByRole('dialog', { name: 'New invoice' })).toBeVisible();
    await expectToFit(page, 'a new record');
  });

test('the owner can show and set up the system on a phone', async ({ page, request }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 360, height: 800 });
  const vincent = await owner(request);
  const made = await records(request, vincent);
  await signIn(page, vincent);
  const at = `/w/${vincent.workspace}`;
  // The checklist of a new workspace stands above the list and leaves it room.
  await create(request, vincent, 'company', { name: 'Nyali Homes' });
  await page.goto(`${at}/o/${NS}.company`);
  await expect(page.getByRole('heading', { name: 'Finish setting up' })).toBeVisible();
  await page.getByRole('listitem').filter({ hasText: 'Nyali Homes' }).tap();
  await expect(page.getByRole('link', { name: 'Open full page' })).toBeVisible();

  await page.goto(`${at}/o/${NS}.ticket/${made.ticket.id}`);
  await expect(page.getByRole('button', { name: 'Wait for customer' })).toBeVisible();
  await expectToFit(page, 'a record with every action');
  await page.getByRole('button', { name: 'More actions' }).tap();
  await expect(page.getByRole('menuitem', { name: 'Share' })).toBeVisible();

  await page.goto(`${at}/settings/sample-data`);
  await expect(page.getByRole('button', { name: 'Load sample data' })).toBeVisible();
  await expectToFit(page, 'sample data');

  await page.goto(`${at}/builder/${NS}.quote`);
  await page.getByRole('button', { name: 'New document' }).tap();
  const editor = page.getByRole('dialog', { name: 'New document' });
  await expectToFit(page, 'a document');
  await editor.getByRole('tab', { name: 'Page' }).tap();
  await expect(editor.getByRole('article', { name: 'Quote Q-2026-0042' })).toContainText('KES 33,751.00');
  await expectToFit(page, 'the page of a document');

  await page.goto(`${at}/builder/${NS}.quote`);
  await page.getByRole('button', { name: 'More ways to add a field' }).tap();
  await page.getByRole('menuitem', { name: 'New calculated field' }).tap();
  const sheet = page.getByRole('dialog', { name: 'New calculated field' });
  await sheet.getByRole('button', { name: 'Insert Total' }).tap();
  await sheet.getByRole('button', { name: 'Insert times' }).tap();
  await sheet.getByLabel('Formula').pressSequentially('0.5');
  await expect(sheet.getByText('KES 16,875.50').filter({ visible: true })).toBeVisible();
  await expectToFit(page, 'a calculated field');
});

test('joins by invitation, signs out and signs in again', async ({ page, request }) => {
  const { email, token } = await invite(request, await owner(request));
  await page.goto(`/invite/${token}`);
  await page.getByLabel('Your name').fill('Amina Otieno');
  await page.getByLabel(/^Password/).fill(PASSWORD);
  await expectToFit(page, 'joining');
  await page.getByRole('button', { name: /^Join/ }).tap();
  await expect(page.getByRole('button', { name: 'Open navigation' })).toBeVisible();

  await page.getByRole('button', { name: 'Open navigation' }).tap();
  await page.getByRole('button', { name: /your account$/ }).tap();
  await page.getByRole('menuitem', { name: 'Sign out' }).tap();
  await signIn(page, { email });
  await expect(page.getByRole('button', { name: 'Open navigation' })).toBeVisible();
});

test('finds a record, changes it and moves it on', async ({ page, request }) => {
  const amina = await client(request, await owner(request));
  await records(request, amina);
  await signIn(page, amina);
  await page.getByRole('button', { name: 'Open navigation' }).tap();
  await page.getByRole('link', { name: 'Invoices' }).tap();
  await expect(page.getByRole('listitem')).toHaveCount(13);
  await page.getByLabel('Search').fill('000417');
  await expect(page.getByRole('listitem')).toHaveCount(1);
  // Anywhere on the card opens it, not only its title.
  await expect(page.getByRole('listitem')).toContainText('KES 33,751.00');
  await page.getByRole('listitem').tap();
  await page.getByRole('link', { name: 'Open full page' }).tap();
  await expect(page.getByRole('heading', { level: 1, name: 'INV-2026-000417' })).toBeVisible();

  await page.getByRole('button', { name: /^Due date/ }).tap();
  await page.getByLabel('Due date').fill('2027-01-31');
  // A phone's date picker has no Enter key.
  await page.getByRole('button', { name: 'Save', exact: true }).tap();
  await expect(page.getByRole('button', { name: /^Due date: 31\/01\/2027/ })).toBeVisible();
  await page.getByRole('button', { name: 'Send', exact: true }).tap();
  await expect(page.getByRole('button', { name: 'Record payment', exact: true })).toBeVisible();
});

test('makes a record', async ({ page, request }) => {
  const amina = await client(request, await owner(request));
  await signIn(page, amina);
  await page.goto(`/w/${amina.workspace}/o/${NS}.person`);
  await page.getByRole('button', { name: 'New person' }).tap();
  const form = page.getByRole('dialog', { name: 'New person' });
  await form.getByLabel(/^Name/).fill('Baraka Mutua');
  await form.getByRole('button', { name: 'Create person' }).tap();
  await expect(page.getByRole('heading', { name: 'Baraka Mutua' })).toBeVisible();
});

test('approves what waits for a decision', async ({ page, request }) => {
  const amina = await client(request, await owner(request));
  await records(request, amina);
  await signIn(page, amina);
  await page.goto(`/w/${amina.workspace}/approvals`);
  const waiting = page.getByRole('button', { name: 'Q-2026-0042' });
  // The worker starts the workflow a moment after the quote is made.
  await expect(async () => {
    await page.reload();
    await expect(waiting).toBeVisible({ timeout: 2_000 });
  }).toPass();
  await waiting.tap();
  await page.getByRole('button', { name: 'Approve', exact: true }).tap();
  await expect(waiting).toBeHidden();
  await page.getByRole('tab', { name: 'Decided' }).tap();
  await expect(page.getByText('Approved by Amina Otieno')).toBeVisible();
});

test('reads a dashboard', async ({ page, request }) => {
  const vincent = await owner(request);
  await records(request, vincent);
  const today = await dashboard(request, vincent);
  const amina = await client(request, vincent);
  await signIn(page, amina);
  await page.goto(`/w/${amina.workspace}/d/${today}`);
  await page.getByRole('combobox', { name: 'Period' }).tap();
  await page.getByRole('option', { name: 'This year' }).tap();
  await expect(page.getByText('KES 33.75K').first()).toBeVisible();
});

test('adds a photo and downloads a document', async ({ page, request }) => {
  const amina = await client(request, await owner(request));
  const made = await records(request, amina);
  await signIn(page, amina);
  await page.goto(`/w/${amina.workspace}/o/${NS}.ticket/${made.ticket.id}`);
  const choosing = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Add photos' }).tap();
  const photo = fileURLToPath(new URL('../../../modules/fixture-showcase/samples/tap.jpg', import.meta.url));
  await (await choosing).setFiles({ name: 'broken-cap.jpg', mimeType: 'image/jpeg', buffer: readFileSync(photo) });
  // The preview comes from storage once the worker has prepared it.
  await expect
    .poll(
      () =>
        page
          .getByRole('link', { name: /^broken-cap/ })
          .locator('img')
          .evaluateAll((all) => all.some((i) => (i as HTMLImageElement).naturalWidth > 0)),
      {
        timeout: 20_000,
      },
    )
    .toBe(true);

  await page.goto(`/w/${amina.workspace}/o/${NS}.quote/${made.quote.id}`);
  const saving = page.waitForEvent('download');
  await page.getByRole('button', { name: 'More actions' }).tap();
  await page.getByRole('menuitem', { name: 'Quote PDF' }).tap();
  const file = await saving;
  expect(file.suggestedFilename()).toBe('Quote Q-2026-0042.pdf');
  expect(
    readFileSync(await file.path())
      .subarray(0, 5)
      .toString(),
  ).toBe('%PDF-');
});

test('groups entries of the sidebar for everyone, by touch', async ({ page, request }) => {
  const boss = await owner(request);
  const amina = await client(request, boss);
  await signIn(page, boss);
  await page.goto(`/w/${boss.workspace}/reports`);
  await page.getByRole('button', { name: 'Open navigation' }).tap();
  await page.getByRole('button', { name: /workspace menu$/ }).tap();
  await page.getByRole('menuitem', { name: 'Edit sidebar' }).tap();
  await page.getByRole('button', { name: 'New group' }).tap();
  await expectToFit(page, 'editing the sidebar');
  await page.getByRole('button', { name: 'Rename New group' }).tap();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Front desk');
  await page.keyboard.press('Enter');
  const first = page
    .getByRole('list', { name: 'Your entries' })
    .getByRole('button', { name: /^More about/ })
    .first();
  const moved = ((await first.getAttribute('aria-label')) ?? '').replace('More about ', '');
  await first.tap();
  await page.getByRole('menuitem', { name: 'Move to group' }).tap();
  await page.getByRole('menuitem', { name: 'Front desk' }).tap();
  await page.getByRole('button', { name: 'Save sidebar' }).tap();
  await expect(page.getByRole('button', { name: 'Open navigation' })).toBeVisible();

  await page.evaluate(() => {
    window.localStorage.clear();
  });
  await signIn(page, amina);
  await page.getByRole('button', { name: 'Open navigation' }).tap();
  await expect(page.getByRole('group', { name: 'Front desk' }).getByRole('link', { name: moved })).toBeVisible();
});
