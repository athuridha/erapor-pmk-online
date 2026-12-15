<script lang="ts">
	import { page } from '$app/state';
	import TutorialLibrary from '$lib/components/tutorial/library.svelte';
	import { tutorialChoices } from '$lib/tutorial/navigation';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
</script>

<TutorialLibrary choices={tutorialChoices(data)} params={page.url.searchParams} />
