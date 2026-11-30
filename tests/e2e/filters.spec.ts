import { expect, test } from '@playwright/test';

// validateSearch on the route: the URL is parsed into a typed object with
// defaults, controls write typed partials via setSearch, and the schema
// serializes back omitting default values (a default state is a clean URL).
test('typed filters read defaults and write typed partials to the URL', async ({ page }) => {
	await page.goto('/playground/filters');

	// Defaults applied: clean URL, typed badge shows them anyway.
	await expect(page).toHaveURL(url => url.search === '');
	await expect(page.getByTestId('filters-typed')).toHaveText('page 1 · status all · q —');

	await page.getByTestId('filters-q').fill('reebok');
	await page.getByTestId('filters-q').press('Enter');
	await expect(page).toHaveURL(url => url.searchParams.get('q') === 'reebok');
	await expect(page.getByTestId('filters-typed')).toHaveText('page 1 · status all · q reebok');
	const qRows = page.getByTestId('filters-rows').locator('tr');
	await expect(qRows.first()).toContainText('reebok');

	// A schema route: a non-default page lands in the URL; back to default is omitted again.
	await page.getByTestId('filters-next').click();
	await expect(page).toHaveURL(url => url.searchParams.get('page') === '2');
	await expect(page).toHaveURL(url => url.searchParams.get('q') === 'reebok');
	await page.getByTestId('filters-prev').click();
	await expect(page).toHaveURL(url => url.searchParams.get('page') === null);
	await expect(page).toHaveURL(url => url.searchParams.get('q') === 'reebok');

	await page.getByTestId('filters-status').selectOption('low stock');
	await expect(page).toHaveURL(url => url.searchParams.get('status') === 'low stock');
	await expect(page.getByTestId('filters-typed')).toHaveText('page 1 · status low stock · q reebok');
	// The schema's status really narrows the server rows.
	const statusCells = await page.getByTestId('filters-rows').locator('tr td:nth-child(4)').allTextContents();
	expect(statusCells.length).toBeGreaterThan(0);
	expect(statusCells.every(status => status === 'low stock')).toBe(true);
});

test('deep-linking a typed filters URL hydrates the typed state', async ({ page }) => {
	await page.goto('/playground/filters?q=adidas&status=archived&page=2');
	await expect(page.getByTestId('filters-typed')).toHaveText('page 2 · status archived · q adidas');
	await expect(page.getByTestId('filters-q')).toHaveValue('adidas');
	await expect(page.getByTestId('filters-prev')).toBeEnabled();
});
