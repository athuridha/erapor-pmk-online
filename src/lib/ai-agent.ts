import { getContext, onMount, setContext } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';

// Each page owns its actions. The provider has no executable tool, selector, URL or form payload.
export type AgentAction = {
	label: string;
	topics: string[];
	run: () => void;
};
type PageActions = { list: () => AgentAction[]; dirty?: () => boolean };
const key = Symbol('app-agent');
type Registry = SvelteMap<symbol, PageActions>;

export function provideAgent() {
	setContext(key, new SvelteMap<symbol, PageActions>());
}
export function useAgent() {
	const pages = getContext<Registry | undefined>(key);
	return {
		actions: () => Array.from(pages?.values() ?? []).flatMap((page) => page.list()),
		isDirty: () => Array.from(pages?.values() ?? []).some((page) => page.dirty?.())
	};
}
export function registerActions(page: PageActions) {
	const pages = getContext<Registry | undefined>(key);
	const id = Symbol();
	onMount(() => {
		pages?.set(id, page);
		return () => {
			pages?.delete(id);
		};
	});
}
