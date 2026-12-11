<script lang="ts">
	let { fields }: { fields: string[] } = $props();
</script>

<p>Lengkapi data berikut di Profil Saya.</p>
<ul class="mt-2 list-disc space-y-1 pl-5">
	{#each fields as field (field)}
		<li>{field}</li>
	{/each}
</ul>
