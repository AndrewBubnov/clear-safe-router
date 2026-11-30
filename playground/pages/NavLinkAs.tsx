import { lazy, Suspense } from 'react';
import { Button as MantineButton } from '@mantine/core';
import type { ElementProps, LinkState } from 'clear-safe-router';
import type { ReactElement } from 'react';

export type NavLinkAs = 'link' | 'mui' | 'mantine';

// LinkProps is a union of destination branches; `as` is typed the same on
// every branch, so spell it out instead of indexing the union.
type LinkAsRenderer = (props: ElementProps<HTMLAnchorElement>, state: LinkState) => ReactElement;

const linkAs: LinkAsRenderer = (props: ElementProps<HTMLAnchorElement>) => <a {...props} />;

// eslint-disable-next-line react-refresh/only-export-components
const MuiButton = lazy(() => import('./MuiNavButton'));

const muiAs: LinkAsRenderer = (props, { isActive }) => (
	<Suspense fallback={<a {...props} />}>
		<MuiButton {...props} variant={isActive ? 'contained' : 'text'} size="small" />
	</Suspense>
);

const mantineAs: LinkAsRenderer = (props, { isActive }) => (
	<MantineButton
		{...props}
		component="a"
		variant={isActive ? 'gradient' : 'subtle'}
		size="compact-md"
		gradient={{ from: 'teal', to: 'blue', deg: 60 }}
	/>
);

export const NAV_LINK_AS: Record<NavLinkAs, LinkAsRenderer> = {
	link: linkAs,
	mui: muiAs,
	mantine: mantineAs,
};
