<script lang="ts">
	import RpmEditor from '$lib/components/rpm/editor.svelte';

	let { data } = $props();
</script>

{#key data.draftKey ?? data.kelasAktif?.id}
	<RpmEditor {data} />
{/key}
