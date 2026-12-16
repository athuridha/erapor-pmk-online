<script lang="ts">
	import { tick } from 'svelte';
	import Icon from '$lib/components/icon.svelte';

	type Option = { value: string; nama: string; detail?: string | null; group?: string };
	let {
		label,
		icon,
		placeholder,
		options,
		value,
		disabled = false,
		choose
	}: {
		label: string;
		icon: 'users' | 'book-open';
		placeholder: string;
		options: Option[];
		value: string | null;
		disabled?: boolean;
		choose: (value: string) => void;
	} = $props();

	const id = $props.id();
	let open = $state(false);
	let query = $state('');
	let active = $state(0);
	let list = $state<HTMLDivElement>();
	let input: HTMLInputElement;
	const selected = $derived(options.find((o) => o.value === value));
	const selectedText = $derived(
		selected ? [selected.nama, selected.detail].filter(Boolean).join(' · ') : ''
	);
	const filtered = $derived.by(() => {
		const words = query.trim().toLowerCase().split(/\s+/);
		if (!words[0]) return options;
		return options.filter((o) => {
			const text = [o.nama, o.detail, o.group].join(' ').toLowerCase();
			return words.every((word) => text.includes(word));
		});
	});

	async function highlight(index: number) {
		active = index;
		await tick();
		const item = list?.querySelector<HTMLElement>('[data-active]');
		if (!item || !list) return;
		if (index === 0) list.scrollTop = 0;
		else if (item.offsetTop < list.scrollTop) list.scrollTop = item.offsetTop;
		else if (item.offsetTop + item.offsetHeight > list.scrollTop + list.clientHeight)
			list.scrollTop = item.offsetTop + item.offsetHeight - list.clientHeight;
	}

	function show() {
		if (open || disabled) return;
		query = '';
		open = true;
		void highlight(
			Math.max(
				0,
				options.findIndex((o) => o.value === value)
			)
		);
	}

	function close() {
		open = false;
		query = '';
	}

	function pick(option: Option) {
		close();
		if (option.value !== value) choose(option.value);
	}

	function keydown(event: KeyboardEvent) {
		if (event.isComposing) return;
		if (event.key === 'Escape' && open) {
			event.preventDefault();
			close();
		} else if (event.key === 'Enter') {
			event.preventDefault();
			if (!open) return show();
			if (filtered[active]) pick(filtered[active]);
		} else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
			event.preventDefault();
			if (!open) return show();
			if (filtered.length)
				void highlight(
					(active + (event.key === 'ArrowUp' ? -1 : 1) + filtered.length) % filtered.length
				);
		}
	}
</script>

<div class="relative min-w-0">
	<label for={id} class="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
		>{label}</label
	>
	<div class="relative flex min-h-11 items-center sm:min-h-10">
		<span class="pointer-events-none absolute left-3 z-10 text-slate-500 dark:text-zinc-400">
			<Icon name={open ? 'search' : icon} class="size-4" />
		</span>
		<input
			bind:this={input}
			{id}
			role="combobox"
			aria-autocomplete="list"
			aria-expanded={open}
			aria-controls={id + '-list'}
			aria-activedescendant={open && filtered[active] ? id + '-' + active : undefined}
			autocomplete="off"
			spellcheck="false"
			{disabled}
			placeholder={open ? 'Cari ' + label.toLowerCase() + '…' : placeholder}
			title={selectedText || placeholder}
			value={open ? query : selectedText}
			onfocus={show}
			onclick={show}
			oninput={(event) => {
				query =
					!open && event instanceof InputEvent ? (event.data ?? '') : event.currentTarget.value;
				open = true;
				void highlight(0);
			}}
			onblur={close}
			onkeydown={keydown}
			class="absolute inset-0 h-full min-w-0 w-full truncate rounded-xl border border-slate-300 bg-white pr-9 pl-9 text-base font-medium text-slate-900 placeholder:font-normal placeholder:text-slate-500 hover:enabled:border-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-50 sm:text-sm dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:disabled:border-zinc-700 dark:disabled:bg-zinc-800/50"
			style:color={!open && selectedText ? 'transparent' : undefined}
		/>
		{#if selectedText}
			<span
				aria-hidden="true"
				class="pointer-events-none relative min-w-0 px-9 py-2 text-sm leading-5 font-medium wrap-anywhere text-slate-900 dark:text-zinc-100"
				class:invisible={open}
			>
				{selectedText}
			</span>
		{/if}
		<span class="pointer-events-none absolute right-3 text-slate-500 dark:text-zinc-400">
			<Icon name="down" class={open ? 'size-4 rotate-180' : 'size-4'} />
		</span>
	</div>
	{#if open}
		<div
			bind:this={list}
			id={id + '-list'}
			role="listbox"
			aria-label={label}
			class="absolute inset-x-0 top-full z-40 mt-1.5 max-h-[min(21rem,45dvh)] overflow-y-auto overscroll-contain rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg dark:border-zinc-700 dark:bg-zinc-900"
		>
			{#each filtered as option, i (option.value)}
				{#if option.group && filtered[i - 1]?.group !== option.group}
					<div
						role="presentation"
						class="px-2.5 pt-2.5 pb-1.5 text-xs font-semibold text-slate-500 dark:text-zinc-400"
					>
						{option.group}
					</div>
				{/if}
				<button
					type="button"
					id={id + '-' + i}
					role="option"
					tabindex="-1"
					aria-selected={option.value === value}
					data-active={i === active ? '' : undefined}
					onmousedown={(event) => event.preventDefault()}
					onclick={() => {
						pick(option);
						input.blur();
					}}
					class="flex min-h-11 w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm text-slate-900 hover:bg-slate-100 aria-selected:font-semibold aria-selected:text-blue-700 data-active:bg-blue-50 sm:min-h-10 dark:text-zinc-100 dark:hover:bg-zinc-800 dark:aria-selected:text-blue-300 dark:data-active:bg-blue-950/70"
				>
					<span class="min-w-0 flex-1 wrap-anywhere">{option.nama}</span>
					{#if option.detail}<span class="text-xs text-slate-500 dark:text-zinc-400"
							>{option.detail}</span
						>{/if}
					{#if option.value === value}<Icon name="check" class="size-4 shrink-0" />{/if}
				</button>
			{:else}
				<p role="status" class="p-3 text-sm text-slate-600 dark:text-zinc-400">
					{label} tidak ditemukan.
				</p>
			{/each}
		</div>
	{/if}
</div>
