import { useCallback, useMemo, useState, type ReactNode } from 'react';
import type { RouterProps } from 'clear-safe-router';
import { browserEnv } from 'clear-safe-router/browser-env';
import { createMemoryEnv } from 'clear-safe-router/testing';
import { SettingsContext } from './settings-context';
import type { NavLinkAs } from './NavLinkAs';
import { DEFAULT_MAX_CACHE_SIZE } from './constants';

export type PrefetchSetting = 'auto' | NonNullable<RouterProps['defaultPrefetch']>;

const createSessionHistory = () => {
	const url = browserEnv.currentUrl();
	const history = createMemoryEnv(url);
	history.setCurrent(url, browserEnv.currentLocation().state);
	// Only replace the history methods. Scroll and transitions still use the DOM.
	return {
		...browserEnv,
		currentLocation: history.currentLocation,
		currentUrl: history.currentUrl,
		push: history.push,
		replace: history.replace,
		back: history.back,
		forward: history.forward,
		go: history.go,
		historyIndex: history.historyIndex,
		onPopState: history.onPopState,
		entries: history.entries,
		index: history.index,
	};
};

export type PlaygroundSettings = {
	isAnimated: boolean;
	useMemoryHistory: boolean;
	memoryHistory: ReturnType<typeof createSessionHistory> | undefined;
	showCacheVisualizer: boolean;
	animationDuration: number | undefined;
	maxCacheSize: number;
	defaultPrefetch: PrefetchSetting;
	minLoaderDuration: number | undefined;
	navLinkAs: NavLinkAs;
};

export const PlaygroundSettingsProvider = ({ children }: { children: ReactNode }) => {
	const [isAnimated, setIsAnimated] = useState(false);
	const [useMemoryHistory, setMemoryHistoryEnabled] = useState(false);
	const [memoryHistory, setMemoryHistory] = useState<ReturnType<typeof createSessionHistory>>();
	const setUseMemoryHistory = useCallback((enabled: boolean) => {
		if (enabled && !memoryHistory) setMemoryHistory(createSessionHistory());
		setMemoryHistoryEnabled(enabled);
	}, [memoryHistory]);
	const [showCacheVisualizer, setShowCacheVisualizer] = useState(true);
	const [animationDuration, setAnimationDuration] = useState<number | undefined>(undefined);
	const [maxCacheSize, setMaxCacheSize] = useState(DEFAULT_MAX_CACHE_SIZE);
	const [defaultPrefetch, setDefaultPrefetch] = useState<PrefetchSetting>('auto');
	const [minLoaderDuration, setMinLoaderDuration] = useState<number | undefined>(0);
	const [navLinkAs, setNavLinkAs] = useState<NavLinkAs>('link');
	const value = useMemo(
		() => ({
			isAnimated,
			animationDuration,
			maxCacheSize,
			setIsAnimated,
			setAnimationDuration,
			setMaxCacheSize,
			useMemoryHistory,
			memoryHistory,
			setUseMemoryHistory,
			showCacheVisualizer,
			setShowCacheVisualizer,
			defaultPrefetch,
			setDefaultPrefetch,
			minLoaderDuration,
			setMinLoaderDuration,
			navLinkAs,
			setNavLinkAs,
		}),
		[
			isAnimated,
			animationDuration,
			maxCacheSize,
			useMemoryHistory,
			memoryHistory,
			setUseMemoryHistory,
			showCacheVisualizer,
			defaultPrefetch,
			minLoaderDuration,
			navLinkAs,
		]
	);
	return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
};
