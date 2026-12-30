/** A hire business's day on a phone: one booking from the quote until nothing is owed. */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { expectToFit } from './fits';
import { day, hireBusiness, signIn } from './world';

const heading = (page: Page, name: string | RegExp): Locator => page.getByRole('heading', { level: 1, name });
const action = (page: Page, name: string): Locator => page.getByRole('button', { name, exact: true });
/** Pick a record in a field that links to one, by typing part of its name. */
async function pick(page: Page, within: Locator, label: string | RegExp, name: string): Promise<void> {
  await within.getByLabel(label).tap();
  await page.keyboard.type(name.slice(0, 6));
  await page.getByRole('option', { name }).tap();
}

test('books, takes a deposit, hands out, takes back with damage, charges and settles', async ({ page, request }) => {
  test.setTimeout(180_000);
  const vincent = await hireBusiness(request);
  await signIn(page, vincent);
  const at = `/w/${vincent.workspace}`;

  await page.goto(`${at}/o/equipmenthire.booking`);
  await page.getByRole('button', { name: 'New booking' }).tap();
  const form = page.getByRole('dialog', { name: 'New booking' });
  await pick(page, form, /^Customer/, 'Wanjiru Kamau');
  await form.getByLabel(/^Event/).fill('Ruracio');
  await form.getByLabel(/^First day/).fill(day(0));
  await form.getByLabel(/^Last day/).fill(day(0));
  await form.getByLabel(/^Deposit to pay first/).fill('1000');
  await form.getByRole('button', { name: 'Create booking' }).tap();
  await page.getByRole('link', { name: 'Open full page' }).tap();
  await expect(heading(page, /^BK-/)).toBeVisible();
  const booking = page.url();

  // The tent runs out before anything is promised.
  await page.getByRole('button', { name: 'Add line' }).tap();
  await pick(page, page.getByRole('table'), 'Item', 'Cheese tent, 100 seats');
  await expect(page.getByText('2 of 2 free')).toBeVisible();
  await page.getByLabel('How many').fill('3');
  await page.getByRole('button', { name: 'Save line' }).tap();
  await expect(page.getByText('Only 2 of 2 free')).toBeVisible();
  await expectToFit(page, 'a booking that asks for too much');
  await action(page, 'Confirm').tap();
  await expect(page.getByText(/Cheese tent, 100 seats: 3 wanted, 2 of 2 free on/)).toBeVisible();
  await page.getByRole('button', { name: /^Change line/ }).tap();
  await page.getByLabel('How many').fill('1');
  await page.getByRole('button', { name: 'Save line' }).tap();

  await page.getByRole('button', { name: 'Add line' }).tap();
  await pick(page, page.getByRole('table'), 'Item', 'Plastic chair, white');
  await page.getByLabel('How many').fill('100');
  await page.getByRole('button', { name: 'Save line' }).tap();
  await expect(page.getByText('KES 8,000.00').first()).toBeVisible();
  await action(page, 'Confirm').tap();
  await expect(page.getByText('Take the deposit first')).toBeVisible();

  const pay = async (amount: string, kind?: string): Promise<void> => {
    await page.goto(booking);
    await page.getByRole('tab', { name: 'Payments' }).tap();
    await page.getByRole('button', { name: 'Add payment' }).tap();
    const payment = page.getByRole('dialog', { name: 'New payment' });
    if (kind !== undefined)
      await payment
        .getByRole('radio', { name: kind })
        .or(payment.getByRole('button', { name: kind }))
        .tap();
    await payment.getByLabel(/^Amount/).fill(amount);
    await payment.getByRole('button', { name: 'Create payment' }).tap();
    // The booking is still there under it.
    await expect(payment).toBeHidden();
    await expect(page).toHaveURL(booking);
  };
  await pay('1000', 'Deposit');
  await action(page, 'Hand out').tap();
  await expect(page.getByText('Account for everything that is out')).toBeVisible();

  // One chair is broken; the rest comes back as it went.
  await page.getByRole('tab', { name: 'Equipment' }).tap();
  await page.getByRole('link', { name: 'Plastic chair, white' }).tap();
  await expect(heading(page, 'Plastic chair, white')).toBeVisible();
  await page.getByRole('button', { name: 'Add return' }).tap();
  const back = page.getByRole('dialog', { name: 'New return' });
  await back.getByLabel(/^In good order/).fill('99');
  await back.getByLabel(/^Damaged/).fill('1');
  await back.getByLabel(/^Charge for damage/).fill('500');
  await expectToFit(page, 'a return');
  await back.getByRole('button', { name: 'Create return' }).tap();
  await expect(back).toBeHidden();

  await page.goto(booking);
  await expect(action(page, 'Close the return')).toBeVisible();
  await expectToFit(page, 'a booking that is out');
  await action(page, 'More actions').tap();
  await page.getByRole('menuitem', { name: 'All back in good order' }).tap();
  await expect(page.getByText('All back in good order: done')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('Collect what the customer still owes')).toBeVisible();
  await expect(page.getByText('KES 7,500.00').first()).toBeVisible();
  await pay('7500');
  await action(page, 'Settle').tap();
  await expect(page.getByText('Moved to Settled')).toBeVisible();

  await page.goto(`${at}/r/equipmenthire.today`);
  await expect(heading(page, 'Today')).toBeVisible();
  await expectToFit(page, 'the first screen of the day');
});
