import { expect, test } from '@playwright/test';
import { nav } from './helpers';

test('animated transitions toggle enables the duration controls', async ({ page }) => {
	await page.goto('/playground/settings');
	const toggle = page.getByLabel('animated transitions');
	const slider = page.locator('[aria-label="Animation duration in milliseconds"]');
	const reset = page.getByRole('button', { name: 'Reset' });

	await expect(toggle).not.toBeChecked();
	await expect(slider).toBeDisabled();
	await expect(reset).toBeDisabled();

	await toggle.focus();
	await page.keyboard.press('Space');
	await expect(toggle).toBeChecked();
	await expect(slider).toBeEnabled();
	await expect(reset).toBeEnabled();

	await slider.press('ArrowRight');
	await expect(slider).toHaveAttribute('aria-valuenow', '510');

	await reset.click();
	await expect(slider).toHaveAttribute('aria-valuenow', '500');
});

test('duration slider and reset apply to the native page transition', async ({ page }) => {
	await page.addInitScript(() => {
		const durations: number[][] = [];
		Object.assign(window, { pageTransitionDurations: durations });
		const start = document.startViewTransition.bind(document);
		document.startViewTransition = (update) => {
			const transition = start(update);
			void transition.ready.then(() => {
				const pageAnimations = document.getAnimations().flatMap(({ effect }) =>
					effect instanceof KeyframeEffect && effect.pseudoElement?.endsWith('(page)')
						? [effect.getComputedTiming().duration]
						: [],
				);
				durations.push([...new Set(pageAnimations.map(Number))]);
			}, () => {});
			return transition;
		};
	});
	const durations = () => page.evaluate(() =>
		(window as Window & { pageTransitionDurations: number[][] }).pageTransitionDurations,
	);
	await page.goto('/playground/settings');
	await page.getByLabel('animated transitions').press('Space');
	const slider = page.getByRole('slider', { name: 'Animation duration in milliseconds' });
	await slider.press('ArrowRight');

	const cacheLink = nav(page).getByRole('link', { name: 'Cache', exact: true });
	await cacheLink.click();
	const customDuration = [510];
	await expect.poll(durations).toEqual([customDuration]);

	await page.getByLabel('Settings', { exact: true }).click();
	await expect.poll(durations).toEqual([customDuration, customDuration]);
	await page.getByRole('button', { name: 'Reset' }).click();
	await cacheLink.click();
	await expect.poll(durations).toEqual([customDuration, customDuration, [250]]);
});

test('cache size setting applies to the cache page', async ({ page }) => {
	await page.goto('/playground/settings');
	const slider = page.getByRole('slider', { name: 'Maximum number of cached loader entries' });

	await expect(slider).toHaveAttribute('aria-valuenow', '4');
	await slider.press('ArrowRight');
	await expect(slider).toHaveAttribute('aria-valuenow', '5');

	await nav(page).getByRole('link', { name: 'Cache', exact: true }).click();

	await expect(page.getByRole('heading', { name: /Cache: eviction/ })).toBeVisible();
	await expect(page.locator('.pg-card').filter({ hasText: 'This playground runs with' })).toContainText(
		'maxCacheSize: 5'
	);
});

test('nav link element setting changes the rendered links live', async ({ page }) => {
	await page.goto('/playground/settings');
	const cacheLink = nav(page).getByRole('link', { name: 'Cache', exact: true });

	await expect(cacheLink).not.toHaveClass(/mantine-Button-root/);
	await expect(cacheLink).toHaveClass(/pg-nav-link/);

	await page.getByRole('radiogroup', { name: 'Nav link element' }).getByText('Mantine button').click();

	await expect(cacheLink).toHaveClass(/mantine-Button-root/);
	await expect(cacheLink).toHaveAttribute('data-variant', 'subtle');

	const preview = page.locator('.pg-nav-presets a.mantine-Button-root');
	await expect(preview).toHaveAttribute('data-variant', 'gradient');
	await expect(preview).toHaveCSS('color', 'rgb(255, 255, 255)');

	await cacheLink.click();
	await expect(page.getByRole('heading', { name: /Cache: eviction/ })).toBeVisible();
	await expect(cacheLink).toHaveAttribute('data-variant', 'gradient');
	await expect(cacheLink).toHaveCSS('color', 'rgb(255, 255, 255)');
});

test('prefetch strategy switches with Mantine segmented control', async ({ page }) => {
	await page.goto('/playground/settings');
	const group = page.getByRole('radiogroup', { name: 'Link prefetch strategy' });
	const auto = group.getByRole('radio', { name: 'auto' });
	const hover = group.getByRole('radio', { name: 'hover' });

	await expect(auto).toBeChecked();
	await group.getByText('hover', { exact: true }).click();
	await expect(hover).toBeChecked();
	await expect(auto).not.toBeChecked();
});

test('status badge is always visible and reflects the route status', async ({ page }) => {
	await page.goto('/playground/settings');

	await expect(page.getByLabel('show badge')).toHaveCount(0);
	const badge = page.locator('.status-badge');
	await expect(badge).toBeVisible();
	await expect(badge).toHaveText('active');
});
