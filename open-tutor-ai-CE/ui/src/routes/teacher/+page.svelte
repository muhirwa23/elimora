<script lang="ts">
	import { goto } from '$app/navigation';
	import { browser } from '$app/environment';
	import { user } from '$lib/stores';
	import { onMount, getContext } from 'svelte';
	import { toast } from 'svelte-sonner';
	import {
		getAssignments,
		createAssignment,
		getAllSubmissions,
		gradeSubmission,
		type AssignmentItem,
		type AssignmentSubmission
	} from '$lib/apis/assignments';

	let loading = true;
	let error: string | null = null;
	const i18n: any = getContext('i18n');

	let assignments: AssignmentItem[] = [];
	let submissions: AssignmentSubmission[] = [];
	let selectedSubmission: AssignmentSubmission | null = null;
	let gradeScore = 90;
	let gradeFeedback = '';
	let showCreateModal = false;
	let isSaving = false;

	// Create Assignment Form
	let newTitle = '';
	let newCourse = 'Cambridge AS & A-Level Mathematics / REB S6 PCM';
	let newSubject = 'Physics & STEM';
	let newTrack: string = 'cambridge_igcse';
	let newPoints = 100;
	let newDuration = 25;
	let newMaxTabs = 3;
	let newVivaSeconds = 60;
	let newRequireFullscreen = true;
	let newBlockClipboard = true;
	let newRequireWebcam = false;
	let newPrompt = '';

	onMount(async () => {
		try {
			loading = true;
			if (!$user) {
				goto('/auth');
				return;
			}
			if ($user.role !== 'teacher' && $user.role !== 'admin') {
				await goto(`/${$user.role}`);
				return;
			}
			await refreshConsoleData();
			loading = false;
		} catch (err: any) {
			error = err?.message || 'An error occurred';
			loading = false;
		}
	});

	async function refreshConsoleData() {
		const token = browser ? localStorage.getItem('token') : null;
		if (!token) return;
		try {
			const [aList, sList] = await Promise.all([getAssignments(token), getAllSubmissions(token)]);
			assignments = aList || [];
			submissions = sList || [];
		} catch (e) {
			console.error('Failed to load teacher console data:', e);
		}
	}

	async function handleCreateAssignment() {
		if (!newTitle.trim()) {
			toast.error('Please enter an assignment title');
			return;
		}
		const token = browser ? localStorage.getItem('token') : null;
		if (!token) return;
		isSaving = true;
		try {
			await createAssignment(token, {
				title: newTitle.trim(),
				description: newPrompt.trim(),
				prompt_instructions: newPrompt.trim(),
				course: newCourse,
				subject: newSubject,
				track: newTrack,
				points: newPoints,
				duration_minutes: newDuration,
				max_tab_switches: newMaxTabs,
				viva_duration_seconds: newVivaSeconds,
				require_fullscreen: newRequireFullscreen,
				block_clipboard: newBlockClipboard,
				require_webcam: newRequireWebcam
			});
			toast.success('FairExam proctored assignment created!');
			showCreateModal = false;
			newTitle = '';
			newPrompt = '';
			await refreshConsoleData();
		} catch (err: any) {
			toast.error(typeof err === 'string' ? err : 'Failed to create assignment');
		} finally {
			isSaving = false;
		}
	}

	function openSubmissionAudit(sub: AssignmentSubmission) {
		selectedSubmission = sub;
		gradeScore = sub.score ?? Math.min(100, sub.trust_score);
		gradeFeedback = sub.teacher_feedback || '';
	}

	async function handleSaveGrade() {
		if (!selectedSubmission) return;
		const token = browser ? localStorage.getItem('token') : null;
		if (!token) return;
		isSaving = true;
		try {
			await gradeSubmission(token, selectedSubmission.id, Number(gradeScore), gradeFeedback);
			await refreshConsoleData();
			selectedSubmission = null;
			toast.success('Grade and forensic review saved!');
		} catch (err: any) {
			toast.error(typeof err === 'string' ? err : 'Failed to save grade');
		} finally {
			isSaving = false;
		}
	}

	function badgeColor(badge: string) {
		if (badge === 'verified_clean')
			return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200';
		if (badge === 'flagged_review')
			return 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200';
		return 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200';
	}
</script>

{#if loading}
	<div class="flex justify-center items-center min-h-screen">
		<div class="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-[#173d38]"></div>
	</div>
{:else if error}
	<div
		class="flex flex-col items-center justify-center min-h-screen bg-gray-100 dark:bg-gray-900 p-6"
	>
		<div class="w-full max-w-4xl bg-white dark:bg-gray-800 rounded-lg shadow-lg p-8">
			<h1 class="text-3xl font-bold text-center mb-4 text-red-600">
				{$i18n.t('Error Loading Teacher Page')}
			</h1>
			<p class="text-gray-700 dark:text-gray-300 text-center mb-6">{error}</p>
			<div class="flex justify-center">
				<button
					class="px-4 py-2 bg-[#173d38] text-[#d5f07b] rounded hover:bg-[#102b2b]"
					on:click={() => goto('/auth')}
				>
					{$i18n.t('Return to Login')}
				</button>
			</div>
		</div>
	</div>
{:else}
	<div class="min-h-screen bg-[#f6f5ed] dark:bg-gray-900 p-6">
		<div class="max-w-6xl mx-auto space-y-6">
			<!-- Header -->
			<div
				class="bg-[#173d38] text-white rounded-2xl p-6 shadow-md flex flex-wrap items-center justify-between gap-4"
			>
				<div>
					<span
						class="inline-block px-2.5 py-0.5 rounded-full text-xs font-bold bg-[#d5f07b] text-[#102b2b]"
					>
						ELIMORA HIGH SCHOOL EDUCATOR &amp; PROCTORING CONSOLE — CAMBRIDGE · IB DIPLOMA · REB
						S1–S6
					</span>
					<h1 class="text-2xl font-bold mt-2">
						{$i18n.t('Welcome to Your Teaching Dashboard')}
					</h1>
					<p class="text-sm text-gray-200 mt-1">
						{$i18n.t(
							'This is your personalized teaching space. Here you can manage your courses, create assignments, and monitor student progress.'
						)}
					</p>
				</div>
				<div class="flex items-center gap-3">
					<button
						type="button"
						on:click={() => (showCreateModal = true)}
						class="px-4 py-2.5 rounded-xl bg-[#d5f07b] text-[#102b2b] font-bold text-xs shadow hover:opacity-95"
					>
						＋ Create FairExam™ Assignment
					</button>
					<button
						type="button"
						on:click={() => goto('/student/assignments')}
						class="px-4 py-2.5 rounded-xl border border-white/30 text-white text-xs font-semibold hover:bg-white/10"
					>
						Preview Student Exam Room ↗
					</button>
				</div>
			</div>

			<!-- Summary KPIs -->
			<div class="grid grid-cols-1 sm:grid-cols-4 gap-4">
				<div class="bg-white dark:bg-gray-800 p-4 rounded-xl shadow-sm border border-gray-200/70">
					<span class="text-xs text-gray-500">Active Proctored Assignments</span>
					<strong class="block text-2xl font-bold text-gray-900 dark:text-white mt-1"
						>{assignments.length}</strong
					>
				</div>
				<div class="bg-white dark:bg-gray-800 p-4 rounded-xl shadow-sm border border-gray-200/70">
					<span class="text-xs text-gray-500">Total Exam Submissions</span>
					<strong class="block text-2xl font-bold text-gray-900 dark:text-white mt-1"
						>{submissions.length}</strong
					>
				</div>
				<div class="bg-white dark:bg-gray-800 p-4 rounded-xl shadow-sm border border-gray-200/70">
					<span class="text-xs text-gray-500">Verified Authentic (≥80% Trust)</span>
					<strong class="block text-2xl font-bold text-emerald-600 mt-1">
						{submissions.filter((s) => s.integrity_badge === 'verified_clean').length}
					</strong>
				</div>
				<div class="bg-white dark:bg-gray-800 p-4 rounded-xl shadow-sm border border-gray-200/70">
					<span class="text-xs text-gray-500">Flagged / Protocol Violations</span>
					<strong class="block text-2xl font-bold text-amber-600 mt-1">
						{submissions.filter((s) => s.integrity_badge !== 'verified_clean').length}
					</strong>
				</div>
			</div>

			<!-- Submissions & Forensic Audit Table -->
			<div class="bg-white dark:bg-gray-800 rounded-2xl shadow-sm border border-gray-200/80 p-6">
				<div class="flex items-center justify-between mb-4">
					<div>
						<h2 class="text-lg font-bold text-gray-900 dark:text-white">
							FairExam™ Forensic Integrity &amp; Submissions Ledger
						</h2>
						<p class="text-xs text-gray-500">
							Click any submission to inspect keystroke biometrics, away-time violations, and the
							60s Viva defense.
						</p>
					</div>
					<button
						type="button"
						on:click={refreshConsoleData}
						class="px-3 py-1.5 rounded-lg border border-gray-300 text-xs font-medium hover:bg-gray-50"
					>
						↻ Refresh
					</button>
				</div>

				{#if submissions.length === 0}
					<p class="text-sm text-gray-500 py-6 text-center">
						No learner submissions recorded yet. Open the Student Exam Room to test a submission!
					</p>
				{:else}
					<div class="overflow-x-auto">
						<table class="w-full text-left text-xs">
							<thead>
								<tr class="border-b border-gray-200 dark:border-gray-700 text-gray-500 uppercase">
									<th class="py-3 pr-4">Learner</th>
									<th class="py-3 pr-4">Assessment</th>
									<th class="py-3 pr-4">Trust Score</th>
									<th class="py-3 pr-4">Tab / Paste</th>
									<th class="py-3 pr-4">Keystroke Proof</th>
									<th class="py-3 pr-4">Grade</th>
									<th class="py-3 text-right">Action</th>
								</tr>
							</thead>
							<tbody class="divide-y divide-gray-100 dark:divide-gray-700">
								{#each submissions as sub (sub.id)}
									<tr class="hover:bg-gray-50 dark:hover:bg-gray-700/40">
										<td class="py-3 pr-4">
											<strong class="block text-gray-900 dark:text-white"
												>{sub.learner_name || 'Learner'}</strong
											>
											<span class="text-gray-500">{sub.learner_email || ''}</span>
										</td>
										<td class="py-3 pr-4 font-medium text-gray-800 dark:text-gray-200">
											{sub.assignment_title || 'Assessment'}
										</td>
										<td class="py-3 pr-4 whitespace-nowrap">
											<span
												class="inline-block whitespace-nowrap px-2.5 py-0.5 rounded-full font-bold {badgeColor(
													sub.integrity_badge
												)}"
											>
												{sub.trust_score}% · {sub.integrity_badge.replace('_', ' ')}
											</span>
										</td>
										<td class="py-3 pr-4 whitespace-nowrap">
											{sub.tab_switches} tabs ({(sub.away_duration_ms / 1000).toFixed(1)}s) · {sub.paste_attempts}
											pastes
										</td>
										<td class="py-3 pr-4 whitespace-nowrap">
											{sub.total_keystrokes} keys ({sub.keystroke_ratio}x)
										</td>
										<td class="py-3 pr-4 font-bold whitespace-nowrap">
											{sub.score !== null && sub.score !== undefined
												? `${sub.score}/${sub.assignment_points || 100}`
												: 'Ungraded'}
										</td>
										<td class="py-3 text-right whitespace-nowrap">
											<button
												type="button"
												on:click={() => openSubmissionAudit(sub)}
												class="px-3 py-1.5 rounded-lg bg-[#173d38] text-[#d5f07b] font-semibold whitespace-nowrap"
											>
												Inspect &amp; Grade
											</button>
										</td>
									</tr>
								{/each}
							</tbody>
						</table>
					</div>
				{/if}
			</div>

			{#if $user}
				<div
					class="bg-white dark:bg-gray-800 p-4 rounded-xl border border-gray-200/70 flex flex-wrap items-center justify-between text-xs text-gray-600 dark:text-gray-300"
				>
					<div>
						<strong>{$i18n.t('Your Account Info:')}</strong>
						{$i18n.t('Full Name')}: {$user.name} · {$i18n.t('Email')}: {$user.email} · {$i18n.t(
							'Role'
						)}: {$user.role}
					</div>
					<button
						class="text-gray-500 underline"
						on:click={() => {
							localStorage.removeItem('token');
							location.href = '/auth';
						}}
					>
						{$i18n.t('Sign Out')}
					</button>
				</div>
			{/if}
		</div>
	</div>
{/if}

<!-- SUBMISSION FORENSIC AUDIT & GRADING MODAL -->
{#if selectedSubmission}
	<div
		class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
		role="dialog"
		aria-modal="true"
	>
		<div
			class="w-full max-w-3xl bg-white dark:bg-gray-900 rounded-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto"
		>
			<div class="flex items-start justify-between">
				<div>
					<h3 class="text-lg font-bold text-gray-900 dark:text-white">
						Forensic Audit: {selectedSubmission.learner_name} — {selectedSubmission.assignment_title}
					</h3>
					<span
						class="inline-block mt-1 px-2.5 py-0.5 rounded-full text-xs font-bold {badgeColor(
							selectedSubmission.integrity_badge
						)}"
					>
						Trust Score: {selectedSubmission.trust_score}% ({selectedSubmission.integrity_badge})
					</span>
				</div>
				<button
					type="button"
					on:click={() => (selectedSubmission = null)}
					class="text-gray-400 hover:text-gray-600 font-bold"
				>
					✕
				</button>
			</div>

			<div
				class="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3 rounded-xl bg-gray-50 dark:bg-gray-800 text-xs"
			>
				<div>
					<span class="text-gray-500 block">Tab Switches</span>
					<strong
						>{selectedSubmission.tab_switches} ({(
							selectedSubmission.away_duration_ms / 1000
						).toFixed(1)}s away)</strong
					>
				</div>
				<div>
					<span class="text-gray-500 block">Fullscreen Exits</span>
					<strong>{selectedSubmission.fullscreen_exits}</strong>
				</div>
				<div>
					<span class="text-gray-500 block">Paste Blocked</span>
					<strong>{selectedSubmission.paste_attempts}</strong>
				</div>
				<div>
					<span class="text-gray-500 block">Keystrokes / Edits</span>
					<strong
						>{selectedSubmission.total_keystrokes} keys / {selectedSubmission.backspace_count} backspaces</strong
					>
				</div>
			</div>

			<div class="space-y-2 text-xs">
				<strong class="block text-gray-700 dark:text-gray-300">Submitted Written Solution:</strong>
				<pre
					class="p-3 rounded-xl bg-gray-50 dark:bg-gray-800 whitespace-pre-wrap font-mono text-gray-800 dark:text-gray-200 border border-gray-200 dark:border-gray-700">{selectedSubmission.answer_text ||
						'No written answer'}</pre>
			</div>

			<div class="space-y-2 text-xs">
				<strong class="block text-amber-800 dark:text-amber-300">
					60-Second Viva Question: {selectedSubmission.viva_question || 'N/A'}
				</strong>
				<pre
					class="p-3 rounded-xl bg-amber-50/60 dark:bg-amber-950/30 whitespace-pre-wrap text-gray-800 dark:text-gray-200 border border-amber-200 dark:border-amber-800">{selectedSubmission.viva_answer ||
						'No Viva defense submitted'}</pre>
			</div>

			{#if selectedSubmission.violation_log && selectedSubmission.violation_log.length > 0}
				<div class="space-y-1.5 text-xs">
					<strong class="block text-red-700 dark:text-red-400">
						Forensic Telemetry Events ({selectedSubmission.violation_log.length}):
					</strong>
					<div
						class="max-h-28 overflow-y-auto rounded-xl border border-red-200 dark:border-red-800 bg-red-50/50 dark:bg-red-950/30 p-2.5 space-y-1"
					>
						{#each selectedSubmission.violation_log as ev}
							<div
								class="flex items-center justify-between text-[11px] text-red-900 dark:text-red-200"
							>
								<span>
									<strong>{ev.event_type}</strong>
									{ev.detail ? `— ${ev.detail}` : ''}
									{ev.away_ms ? ` (${(ev.away_ms / 1000).toFixed(1)}s)` : ''}
								</span>
								<span class="text-red-600/80 font-mono">{ev.timestamp?.slice(11, 19) || ''}</span>
							</div>
						{/each}
					</div>
				</div>
			{/if}

			<div
				class="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-gray-200 dark:border-gray-700 text-xs"
			>
				<div>
					<label class="block font-semibold mb-1" for="grade-score">Score (0–100)</label>
					<input
						id="grade-score"
						type="number"
						min="0"
						max="100"
						bind:value={gradeScore}
						class="w-full p-2 rounded-lg border border-gray-300 dark:bg-gray-800"
					/>
				</div>
				<div class="sm:col-span-2">
					<label class="block font-semibold mb-1" for="grade-feedback">Instructor Feedback</label>
					<input
						id="grade-feedback"
						type="text"
						bind:value={gradeFeedback}
						placeholder="Verified authentic work..."
						class="w-full p-2 rounded-lg border border-gray-300 dark:bg-gray-800"
					/>
				</div>
			</div>

			<div class="flex justify-end gap-2 pt-2">
				<button
					type="button"
					on:click={() => (selectedSubmission = null)}
					class="px-4 py-2 rounded-lg text-xs text-gray-600"
				>
					Close
				</button>
				<button
					type="button"
					disabled={isSaving}
					on:click={handleSaveGrade}
					class="px-5 py-2 rounded-lg bg-[#173d38] text-[#d5f07b] text-xs font-bold"
				>
					{isSaving ? 'Saving...' : 'Save Grade'}
				</button>
			</div>
		</div>
	</div>
{/if}

<!-- CREATE FAIREXAM ASSIGNMENT MODAL -->
{#if showCreateModal}
	<div
		class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
		role="dialog"
		aria-modal="true"
	>
		<div class="w-full max-w-xl bg-white dark:bg-gray-900 rounded-2xl p-6 space-y-4 text-xs">
			<h3 class="text-lg font-bold text-gray-900 dark:text-white">
				Create FairExam™ Proctored Assignment
			</h3>

			<div class="space-y-3">
				<div>
					<label class="block font-semibold mb-1" for="new-title">Assignment Title</label>
					<input
						id="new-title"
						type="text"
						bind:value={newTitle}
						placeholder="e.g., Cambridge A-Level Mechanics Paper 4, IB TOK Essay Defense, or REB S6 Physics Exam"
						class="w-full p-2.5 rounded-lg border border-gray-300 dark:bg-gray-800"
					/>
				</div>

				<div class="grid grid-cols-2 gap-3">
					<div>
						<label class="block font-semibold mb-1" for="new-track"
							>High School Curriculum Track</label
						>
						<select
							id="new-track"
							bind:value={newTrack}
							class="w-full p-2.5 rounded-lg border border-gray-300 dark:bg-gray-800"
						>
							<option value="cambridge_igcse">Cambridge IGCSE &amp; AS/A-Level</option>
							<option value="ib_diploma">IB MYP &amp; Diploma Programme (DP / TOK)</option>
							<option value="reb_secondary">REB Secondary School (S1–S6)</option>
						</select>
					</div>
					<div>
						<label class="block font-semibold mb-1" for="new-course"
							>Class / Combination / Module</label
						>
						<input
							id="new-course"
							type="text"
							bind:value={newCourse}
							class="w-full p-2.5 rounded-lg border border-gray-300 dark:bg-gray-800"
						/>
					</div>
				</div>

				<div class="grid grid-cols-3 gap-3">
					<div>
						<label class="block font-semibold mb-1" for="new-dur">Duration (min)</label>
						<input
							id="new-dur"
							type="number"
							bind:value={newDuration}
							class="w-full p-2 rounded-lg border border-gray-300 dark:bg-gray-800"
						/>
					</div>
					<div>
						<label class="block font-semibold mb-1" for="new-tabs">Max Tab Switches</label>
						<input
							id="new-tabs"
							type="number"
							bind:value={newMaxTabs}
							class="w-full p-2 rounded-lg border border-gray-300 dark:bg-gray-800"
						/>
					</div>
					<div>
						<label class="block font-semibold mb-1" for="new-viva">Viva Timer (sec)</label>
						<input
							id="new-viva"
							type="number"
							bind:value={newVivaSeconds}
							class="w-full p-2 rounded-lg border border-gray-300 dark:bg-gray-800"
						/>
					</div>
				</div>

				<div>
					<label class="block font-semibold mb-1" for="new-prompt"
						>Instructions &amp; Questions</label
					>
					<textarea
						id="new-prompt"
						rows="4"
						bind:value={newPrompt}
						placeholder="Describe the scenario or problem learners must solve in their own words..."
						class="w-full p-2.5 rounded-lg border border-gray-300 dark:bg-gray-800"
					></textarea>
				</div>
			</div>

			<div class="flex justify-end gap-2 pt-2">
				<button
					type="button"
					on:click={() => (showCreateModal = false)}
					class="px-4 py-2 rounded-lg text-gray-600"
				>
					Cancel
				</button>
				<button
					type="button"
					disabled={isSaving}
					on:click={handleCreateAssignment}
					class="px-5 py-2 rounded-lg bg-[#173d38] text-[#d5f07b] font-bold"
				>
					{isSaving ? 'Creating...' : 'Publish Proctored Assignment'}
				</button>
			</div>
		</div>
	</div>
{/if}
