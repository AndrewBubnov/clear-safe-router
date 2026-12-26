import { expect, test } from '@playwright/test';
import { nav } from './helpers';

test('home lists every demo and the gear opens settings', async ({ page }) => {
	await page.goto('/playground');

	await expect(page.locator('.pg-card-home')).toHaveCount(12);
	await expect(page.getByRole('heading', { name: 'External data cache' })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toHaveCount(0);

	await page.locator('.pg-gear-link').click();

	await expect(page).toHaveURL(/\/playground\/settings$/);
	await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
});

test('nav link opens the deferred render demo', async ({ page }) => {
	await page.goto('/playground');

	await nav(page).getByRole('link', { name: 'Deferred', exact: true }).click();

	await expect(page).toHaveURL(/\/playground\/deferred$/);
	await expect(page.getByRole('heading', { name: 'Deferred render' })).toBeVisible();
});

for (const width of [390, 1000]) {
	test(`menu exposes every nav link at ${width}px`, async ({ page }) => {
		await page.setViewportSize({ width, height: 844 });
		await page.goto('/playground');

		const toggle = page.getByRole('button', { name: 'Open navigation menu' });
		await expect(toggle).toBeVisible();
		await toggle.click();

		// 15 demo links across three groups + the settings footer link.
		await expect(nav(page).getByRole('link')).toHaveCount(16);
		await expect(page.locator('.pg-gear-link')).toBeVisible();
	});
}

test('nested nav group collapses and expands its links', async ({ page }) => {
	await page.goto('/playground');
	const home = nav(page).getByRole('link', { name: 'Home', exact: true });
	const nested = nav(page).getByRole('link', { name: 'Nested', exact: true });
	const group = nav(page).getByRole('button', { name: 'Navigation' });

	await expect(group).toHaveAttribute('aria-expanded', 'true');
	await expect(nested).toBeVisible();

	await group.click();
	await expect(group).toHaveAttribute('aria-expanded', 'false');
	await expect(nested).toBeHidden();
	await expect(home).toBeVisible();

	await group.click();
	await expect(group).toHaveAttribute('aria-expanded', 'true');
	await expect(nested).toBeVisible();
});
