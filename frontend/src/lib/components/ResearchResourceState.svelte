<script lang="ts">
	import EmptyState from './EmptyState.svelte';
	import LoadingSkeleton from './LoadingSkeleton.svelte';

	type ResourceStateName = 'loading' | 'unauthorized' | 'missing' | 'unsupported' | 'error';

	type ResourceNotice = {
		title: string;
		body: string;
		link: { href: string; label: string } | null;
	};

	type Props = {
		state: ResourceStateName;
		loadingClass: string;
		linkAlign: 'start' | 'stretch';
		notice?: ResourceNotice | null;
		notices?: Partial<Record<Exclude<ResourceStateName, 'loading'>, ResourceNotice>> | null;
	};

	let {
		state,
		loadingClass,
		linkAlign,
		notice = null,
		notices = null
	}: Props = $props();

	const copy = $derived(
		notice ?? (state === 'loading' ? null : notices?.[state] ?? null)
	);
</script>

{#if state === 'loading'}
	<div class={loadingClass || undefined} aria-busy="true">
		<LoadingSkeleton count={3} type="card" />
	</div>
{:else if state === 'unauthorized' || state === 'missing' || state === 'unsupported' || state === 'error'}
	{#if copy}
		<EmptyState title={copy.title} body={copy.body} />
		{#if copy.link}
			<a class="text-link" class:align-start={linkAlign === 'start'} href={copy.link.href}>{copy.link.label}</a>
		{/if}
	{/if}
{/if}

<style>
	.text-link {
		color: var(--teal);
		font-weight: 700;
		text-underline-offset: 2px;
	}

	.text-link.align-start {
		align-self: flex-start;
	}
</style>
