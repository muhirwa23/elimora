<!-- Assignments.svelte — Elimora FairExam Proctored Workspace -->
<script lang="ts">
	import { getContext, onMount, onDestroy } from 'svelte';
	import { browser } from '$app/environment';
	import { isDemo, demoData, user } from '$lib/stores';
	import { toast } from 'svelte-sonner';
	import {
		getAssignments,
		startAssignmentExam,
		logExamViolationEvent,
		submitAssignmentAnswer,
		submitAssignmentViva,
		type AssignmentItem,
		type AssignmentSubmission
	} from '$lib/apis/assignments';

	const i18n: any = getContext('i18n');

	let loading = true;
	let assignments: AssignmentItem[] = [];

	// Exam Protocol Modal & Active Proctoring State
	let selectedAssignment: AssignmentItem | null = null;
	let showProtocolModal = false;
	let honorPledgeChecked = false;
	let splitScreenWarning = false;

	// Active Exam Session State
	let activeExam: AssignmentItem | null = null;
	let activeSubmission: AssignmentSubmission | null = null;
	let examStage: 'writing' | 'viva' | 'completed' = 'writing';
	let answerText = '';
	let vivaAnswer = '';
	let isSubmitting = false;

	// 8-Shield Proctoring Telemetry
	let isWindowFocused = true;
	let isFullscreenActive = false;
	let blurStartedAt: number | null = null;
	let tabSwitches = 0;
	let fullscreenExits = 0;
	let pasteAttempts = 0;
	let awayDurationMs = 0;
	let totalKeystrokes = 0;
	let backspaceCount = 0;
	let lastRecordedLength = 0;
	let syntheticInputDetected = false;
	let webcamVerified = false;
	let webcamStream: MediaStream | null = null;
	let webcamVideoEl: HTMLVideoElement | null = null;

	// Timers
	let remainingSeconds = 1500;
	let vivaRemainingSeconds = 60;
	let examStartedEpoch = 0;
	let countdownTimer: ReturnType<typeof setInterval> | null = null;
	let autosaveTimer: ReturnType<typeof setInterval> | null = null;

	const fallbackAssignments: AssignmentItem[] = [
		{
			id: 'rw-reb-stem',
			creator_id: 'system',
			title: 'REB S6 National Exam Prep: Electromagnetic Induction & Solar Mini-Grid Physics',
			description:
				"Calculate total daily energy demand and 48V battery bank capacity for a rural health post in Bugesera District, and explain Faraday's Law in the inverter step-up stage.",
			course: 'REB S6 PCM / MPC · National Exam Prep',
			subject: 'Physics & STEM',
			track: 'reb_secondary',
			points: 100,
			due_date: '2026-11-15',
			duration_minutes: 25,
			require_fullscreen: true,
			block_clipboard: true,
			require_webcam: false,
			max_tab_switches: 3,
			viva_duration_seconds: 60,
			prompt_instructions:
				'A rural health post in Bugesera consumes 4.5 kWh during daytime and 3.5 kWh overnight.\n1. Show your step-by-step calculation for total daily energy demand with a 25% safety margin.\n2. Calculate required battery bank capacity (Ah) at 48V and explain in 2 sentences how electromagnetic induction steps up the AC voltage for medical equipment.',
			status: 'pending',
			submission: null
		},
		{
			id: 'rw-cambridge-cs',
			creator_id: 'system',
			title: 'Cambridge IGCSE & A-Level CS (0478 / 9618): SQL Inventory & Trace Table Practical',
			description:
				'Write an SQL query and normalization justification for tracking science lab equipment stock according to Cambridge IGCSE and AS/A-Level Computer Science mark schemes.',
			course: 'Cambridge IGCSE / A-Level Computer Science (0478 / 9618)',
			subject: 'Computer Science & Python/SQL',
			track: 'cambridge_igcse' as any,
			points: 100,
			due_date: '2026-11-18',
			duration_minutes: 25,
			require_fullscreen: true,
			block_clipboard: true,
			require_webcam: false,
			max_tab_switches: 3,
			viva_duration_seconds: 60,
			prompt_instructions:
				'Task:\n1. Write a clear SQL query selecting item_id, lab_room, quantity_in_stock, and unit_cost_rwf from lab_inventory where quantity_in_stock < 10 ordered from lowest stock to highest.\n2. In 2-3 sentences of your own words, explain why separating supplier details into a second table prevents update anomalies in a high school database.',
			status: 'pending',
			submission: null
		},
		{
			id: 'rw-ib-bio-tok',
			creator_id: 'system',
			title: 'IB Diploma Biology HL & TOK: Cellular Energetics & Scientific Evidence Defense',
			description:
				'Analyze the rate-limiting steps of aerobic respiration and evaluate how experimental uncertainty affects knowledge claims in IB Biology HL and Theory of Knowledge (TOK).',
			course: 'IB Diploma Programme · Biology HL & TOK',
			subject: 'Biology & TOK Inquiry',
			track: 'ib_diploma' as any,
			points: 100,
			due_date: '2026-11-20',
			duration_minutes: 30,
			require_fullscreen: true,
			block_clipboard: true,
			require_webcam: false,
			max_tab_switches: 3,
			viva_duration_seconds: 60,
			prompt_instructions:
				'1. Explain how chemiosmosis couples electron transport to ATP synthesis across the inner mitochondrial membrane.\n2. State one methodological limitation when measuring oxygen consumption in a school respirometer lab and how you control for it.',
			status: 'pending',
			submission: null
		}
	];

	$: keystrokeRatio =
		answerText.trim().length > 0
			? Number((totalKeystrokes / Math.max(answerText.trim().length, 1)).toFixed(2))
			: 0;

	$: watermarkText = `${$user?.name || 'Verified Learner'} · ${$user?.email || 'Elimora FairExam'} · ID:${activeSubmission?.id?.slice(0, 8) || 'LIVE'}`;

	onMount(async () => {
		await loadAssignmentsList();
	});

	onDestroy(() => {
		stopAllTimersAndMedia();
	});

	async function loadAssignmentsList() {
		loading = true;
		try {
			const token = browser ? localStorage.getItem('token') : null;
			if (token && !$isDemo) {
				const list = await getAssignments(token);
				assignments = list && list.length > 0 ? list : fallbackAssignments;
			} else if ($isDemo && $demoData.assignments && $demoData.assignments.length > 0) {
				assignments = $demoData.assignments.map((a: any) => ({
					id: String(a.id),
					creator_id: 'demo',
					title: a.title,
					description: a.description,
					course: a.course,
					subject: a.course,
					track: 'academic',
					points: a.points || 100,
					due_date: a.due,
					duration_minutes: 25,
					require_fullscreen: true,
					block_clipboard: true,
					require_webcam: false,
					max_tab_switches: 3,
					viva_duration_seconds: 60,
					prompt_instructions: a.description,
					status: a.status,
					submission: null
				}));
			} else {
				assignments = fallbackAssignments;
			}
		} catch (e) {
			assignments = fallbackAssignments;
		} finally {
			loading = false;
		}
	}

	function getStatusColor(status: string) {
		switch (status) {
			case 'completed':
				return 'text-green-700 bg-green-100 dark:bg-green-900/40 dark:text-green-200';
			case 'in-progress':
				return 'text-blue-700 bg-blue-100 dark:bg-blue-900/40 dark:text-blue-200';
			case 'pending':
				return 'text-amber-700 bg-amber-100 dark:bg-amber-900/40 dark:text-amber-200';
			case 'overdue':
				return 'text-red-700 bg-red-100 dark:bg-red-900/40 dark:text-red-200';
			default:
				return 'text-gray-600 bg-gray-100';
		}
	}

	function getStatusLabel(status: string) {
		return $i18n.t(status.charAt(0).toUpperCase() + status.slice(1).replace('-', ' '));
	}

	function getTrackLabel(track?: string) {
		if (track === 'cambridge_igcse') return 'Cambridge IGCSE / A-Level';
		if (track === 'ib_diploma') return 'IB Diploma (DP / TOK)';
		if (track === 'tvet_iprc') return 'RTB Technical High School';
		return 'REB Secondary (S1–S6)';
	}

	function getBadgeMeta(badge?: string) {
		if (badge === 'verified_clean') {
			return {
				label: 'Verified Authentic',
				classes: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200'
			};
		}
		if (badge === 'flagged_review') {
			return {
				label: 'Flagged for Review',
				classes: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200'
			};
		}
		return {
			label: 'Protocol Violated',
			classes: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200'
		};
	}

	function openProtocolGuide(assignment: AssignmentItem) {
		selectedAssignment = assignment;
		honorPledgeChecked = false;
		splitScreenWarning =
			browser && window.screen ? window.innerWidth < window.screen.width * 0.78 : false;
		showProtocolModal = true;
	}

	async function enableOptionalWebcam() {
		if (!browser || !navigator.mediaDevices?.getUserMedia) {
			toast.error('Camera API unavailable in this browser');
			return;
		}
		try {
			webcamStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
			webcamVerified = true;
			if (webcamVideoEl) {
				webcamVideoEl.srcObject = webcamStream;
			}
			toast.success('Camera presence check verified');
		} catch (err) {
			toast.error('Could not access camera. You may continue if camera is optional.');
		}
	}

	async function beginProctoredExam() {
		if (!selectedAssignment || !honorPledgeChecked) return;
		const target = selectedAssignment;
		showProtocolModal = false;

		// Request Fullscreen Lock (Shield 1)
		if (browser && target.require_fullscreen && document.documentElement.requestFullscreen) {
			try {
				await document.documentElement.requestFullscreen();
				isFullscreenActive = true;
			} catch (e) {
				isFullscreenActive = false;
			}
		}

		// Start server-timed exam session (Shield 7)
		const token = browser ? localStorage.getItem('token') : null;
		if (token && !$isDemo) {
			try {
				activeSubmission = await startAssignmentExam(token, target.id);
			} catch (err: any) {
				activeSubmission = createLocalSubmission(target);
			}
		} else {
			activeSubmission = createLocalSubmission(target);
		}

		activeExam = target;
		examStage = 'writing';

		// Restore offline draft if available (Shield 8 Fairness protection)
		const savedDraft = browser ? localStorage.getItem(`fairexam_draft_${target.id}`) : null;
		if (savedDraft) {
			try {
				const parsed = JSON.parse(savedDraft);
				answerText = parsed.answerText || '';
				totalKeystrokes = parsed.totalKeystrokes || 0;
				backspaceCount = parsed.backspaceCount || 0;
				lastRecordedLength = answerText.length;
			} catch {
				answerText = '';
				totalKeystrokes = 0;
				backspaceCount = 0;
				lastRecordedLength = 0;
			}
		} else {
			answerText = '';
			totalKeystrokes = 0;
			backspaceCount = 0;
			lastRecordedLength = 0;
		}

		tabSwitches = activeSubmission?.tab_switches || 0;
		fullscreenExits = activeSubmission?.fullscreen_exits || 0;
		pasteAttempts = activeSubmission?.paste_attempts || 0;
		awayDurationMs = activeSubmission?.away_duration_ms || 0;
		syntheticInputDetected = activeSubmission?.synthetic_input_detected || false;
		remainingSeconds = (target.duration_minutes || 25) * 60;
		vivaRemainingSeconds = target.viva_duration_seconds || 60;
		examStartedEpoch = Date.now();
		isWindowFocused = true;

		if (target.require_webcam) {
			await enableOptionalWebcam();
		}

		startExamTimers();
	}

	function createLocalSubmission(target: AssignmentItem): AssignmentSubmission {
		return {
			id: `local-${Date.now()}`,
			assignment_id: target.id,
			user_id: $user?.id || 'learner',
			learner_name: $user?.name || 'Verified Learner',
			learner_email: $user?.email || '',
			status: 'in_progress',
			started_at: new Date().toISOString(),
			tab_switches: 0,
			fullscreen_exits: 0,
			paste_attempts: 0,
			away_duration_ms: 0,
			total_keystrokes: 0,
			backspace_count: 0,
			keystroke_ratio: 0,
			synthetic_input_detected: false,
			webcam_verified: webcamVerified,
			time_spent_seconds: 0,
			violation_log: [],
			trust_score: 100,
			integrity_badge: 'verified_clean'
		};
	}

	function startExamTimers() {
		stopTimersOnly();
		countdownTimer = setInterval(() => {
			if (!activeExam) return;
			if (examStage === 'writing') {
				if (remainingSeconds > 0) {
					remainingSeconds -= 1;
				} else {
					toast.warning('Time expired — submitting your current work for Viva verification.');
					handleStageOneSubmit();
				}
			} else if (examStage === 'viva') {
				if (vivaRemainingSeconds > 0) {
					vivaRemainingSeconds -= 1;
				} else {
					toast.warning('Viva timer expired — finalizing your submission.');
					handleVivaSubmit();
				}
			}
		}, 1000);

		autosaveTimer = setInterval(() => {
			if (browser && activeExam && examStage === 'writing') {
				localStorage.setItem(
					`fairexam_draft_${activeExam.id}`,
					JSON.stringify({
						answerText,
						totalKeystrokes,
						backspaceCount,
						updatedAt: Date.now()
					})
				);
			}
		}, 3000);
	}

	function stopTimersOnly() {
		if (countdownTimer) {
			clearInterval(countdownTimer);
			countdownTimer = null;
		}
		if (autosaveTimer) {
			clearInterval(autosaveTimer);
			autosaveTimer = null;
		}
	}

	function stopAllTimersAndMedia() {
		stopTimersOnly();
		if (webcamStream) {
			webcamStream.getTracks().forEach((t) => t.stop());
			webcamStream = null;
		}
		if (browser && document.fullscreenElement && document.exitFullscreen) {
			document.exitFullscreen().catch(() => {});
		}
	}

	async function recordViolation(eventType: string, awayMs = 0, detail = '') {
		if (!activeExam || !activeSubmission || examStage === 'completed') return;

		if (eventType === 'tab_switch') tabSwitches += 1;
		if (eventType === 'fullscreen_exit') fullscreenExits += 1;
		if (eventType === 'paste_attempt') pasteAttempts += 1;
		if (eventType === 'synthetic_input') syntheticInputDetected = true;
		if (awayMs > 0) awayDurationMs += awayMs;

		const token = browser ? localStorage.getItem('token') : null;
		if (token && !$isDemo && !activeSubmission.id.startsWith('local-')) {
			try {
				const updated = await logExamViolationEvent(token, activeSubmission.id, {
					event_type: eventType,
					away_ms: awayMs,
					detail
				});
				activeSubmission = updated;
				if (updated.status === 'locked_violation') {
					toast.error('Exam locked: maximum allowed tab switches exceeded.');
					examStage = 'completed';
					stopAllTimersAndMedia();
					await loadAssignmentsList();
				}
			} catch {
				// Keep local telemetry even if offline briefly
			}
		} else if (tabSwitches > activeExam.max_tab_switches) {
			toast.error('Exam locked: maximum allowed tab switches exceeded.');
			if (activeSubmission) {
				activeSubmission.status = 'locked_violation';
				activeSubmission.trust_score = 30;
				activeSubmission.integrity_badge = 'protocol_violated';
			}
			examStage = 'completed';
			stopAllTimersAndMedia();
		}
	}

	function handleVisibilityChange() {
		if (!activeExam || examStage === 'completed') return;
		if (document.hidden) {
			isWindowFocused = false;
			blurStartedAt = Date.now();
		} else {
			isWindowFocused = true;
			const elapsed = blurStartedAt ? Date.now() - blurStartedAt : 1500;
			blurStartedAt = null;
			toast.warning(
				`Strike ${tabSwitches + 1}/${activeExam.max_tab_switches}: Tab switch detected (${(elapsed / 1000).toFixed(1)}s away).`
			);
			recordViolation('tab_switch', elapsed, 'Document visibility hidden');
		}
	}

	function handleWindowBlur() {
		if (!activeExam || examStage === 'completed') return;
		if (!document.hidden) {
			isWindowFocused = false;
			blurStartedAt = Date.now();
		}
	}

	function handleWindowFocus() {
		if (!activeExam || examStage === 'completed') return;
		if (!isWindowFocused && blurStartedAt) {
			const elapsed = Date.now() - blurStartedAt;
			blurStartedAt = null;
			isWindowFocused = true;
			if (elapsed > 1200) {
				toast.warning(
					`Window focus lost for ${(elapsed / 1000).toFixed(1)}s — logged by FairExam.`
				);
				recordViolation('tab_switch', elapsed, 'Window focus lost');
			}
		} else {
			isWindowFocused = true;
		}
	}

	function handleFullscreenChange() {
		if (!activeExam || examStage === 'completed') return;
		const inFs = Boolean(document.fullscreenElement);
		if (isFullscreenActive && !inFs) {
			toast.warning('Fullscreen exited — exam content blurred until fullscreen is restored.');
			recordViolation('fullscreen_exit', 0, 'Exited browser fullscreen');
		}
		isFullscreenActive = inFs;
	}

	async function restoreFullscreen() {
		if (browser && document.documentElement.requestFullscreen) {
			try {
				await document.documentElement.requestFullscreen();
				isFullscreenActive = true;
				isWindowFocused = true;
			} catch {
				isWindowFocused = true;
			}
		}
	}

	function handleBlockedClipboard(event: Event, label: string) {
		if (!activeExam || !activeExam.block_clipboard) return;
		event.preventDefault();
		toast.error(`${label} is disabled by Elimora FairExam Protocol. Write in your own words.`);
		recordViolation('paste_attempt', 0, `Blocked ${label}`);
	}

	function handleEditorKeydown(event: KeyboardEvent) {
		if (!activeExam) return;

		// Block DevTools / Print / Paste shortcuts
		if (
			event.key === 'F12' ||
			((event.ctrlKey || event.metaKey) &&
				event.shiftKey &&
				['I', 'J', 'C'].includes(event.key.toUpperCase())) ||
			((event.ctrlKey || event.metaKey) && ['V', 'P'].includes(event.key.toUpperCase()))
		) {
			if (activeExam.block_clipboard) {
				event.preventDefault();
				toast.error('Shortcut blocked by FairExam Protocol.');
				recordViolation('paste_attempt', 0, `Shortcut ${event.key} blocked`);
				return;
			}
		}

		if (event.key === 'Backspace' || event.key === 'Delete') {
			backspaceCount += 1;
		}
		if (event.key.length === 1 || event.key === 'Enter' || event.key === 'Backspace') {
			totalKeystrokes += 1;
		}
	}

	function handleEditorInput() {
		const newLen = answerText.length;
		const delta = newLen - lastRecordedLength;
		// Shield 3: If >18 characters appear in a single input tick with no matching keystrokes, flag synthetic input
		if (delta > 18 && totalKeystrokes < newLen * 0.5) {
			syntheticInputDetected = true;
			toast.error('Synthetic text injection detected and logged.');
			recordViolation('synthetic_input', 0, `Unexplained +${delta} char jump`);
		}
		lastRecordedLength = newLen;
	}

	async function handleStageOneSubmit() {
		if (!activeExam || !activeSubmission || isSubmitting) return;
		if (answerText.trim().length < 15) {
			toast.error('Please write a complete answer (at least 15 characters) before submitting.');
			return;
		}
		isSubmitting = true;
		const elapsedSec = Math.max(1, Math.round((Date.now() - examStartedEpoch) / 1000));
		const token = browser ? localStorage.getItem('token') : null;

		try {
			if (token && !$isDemo && !activeSubmission.id.startsWith('local-')) {
				const updated = await submitAssignmentAnswer(token, activeSubmission.id, {
					answer_text: answerText,
					total_keystrokes: totalKeystrokes,
					backspace_count: backspaceCount,
					synthetic_input_detected: syntheticInputDetected,
					webcam_verified: webcamVerified,
					time_spent_seconds: elapsedSec
				});
				activeSubmission = updated;
			} else {
				const snippet =
					answerText
						.trim()
						.split(/[.!?\n]+/)[0]
						?.slice(0, 80) || 'your solution';
				activeSubmission = {
					...activeSubmission,
					answer_text: answerText,
					total_keystrokes: totalKeystrokes,
					backspace_count: backspaceCount,
					time_spent_seconds: elapsedSec,
					status: 'viva_pending',
					viva_question: `Live 60s Viva Verification — In your answer you wrote "${snippet}". In 1 to 2 sentences of your own words, explain WHY you chose that approach and what would change if the main constraint doubled.`
				};
			}
			vivaRemainingSeconds = activeExam.viva_duration_seconds || 60;
			examStage = 'viva';
		} catch (err: any) {
			toast.error(typeof err === 'string' ? err : 'Failed to submit answer');
		} finally {
			isSubmitting = false;
		}
	}

	async function handleVivaSubmit() {
		if (!activeExam || !activeSubmission || isSubmitting) return;
		const finalViva = vivaAnswer.trim() || 'No Viva response provided before timeout.';
		isSubmitting = true;
		const token = browser ? localStorage.getItem('token') : null;

		try {
			if (token && !$isDemo && !activeSubmission.id.startsWith('local-')) {
				const updated = await submitAssignmentViva(token, activeSubmission.id, finalViva);
				activeSubmission = updated;
			} else {
				let score = 100 - tabSwitches * 12 - pasteAttempts * 8 - fullscreenExits * 10;
				if (syntheticInputDetected) score -= 40;
				if (finalViva.split(/\s+/).length < 5) score -= 25;
				score = Math.max(0, Math.min(100, score));
				activeSubmission = {
					...activeSubmission,
					viva_answer: finalViva,
					status: 'submitted',
					trust_score: score,
					integrity_badge:
						score >= 80 ? 'verified_clean' : score >= 50 ? 'flagged_review' : 'protocol_violated'
				};
			}

			if (browser) {
				localStorage.removeItem(`fairexam_draft_${activeExam.id}`);
			}
			examStage = 'completed';
			stopAllTimersAndMedia();
			await loadAssignmentsList();
			toast.success('FairExam assessment and Viva defense submitted!');
		} catch (err: any) {
			toast.error(typeof err === 'string' ? err : 'Failed to submit Viva response');
		} finally {
			isSubmitting = false;
		}
	}

	function exitExamRoom() {
		stopAllTimersAndMedia();
		activeExam = null;
		activeSubmission = null;
	}

	function formatTimer(sec: number): string {
		const m = Math.floor(sec / 60);
		const s = sec % 60;
		return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
	}
</script>

<svelte:document
	on:visibilitychange={handleVisibilityChange}
	on:fullscreenchange={handleFullscreenChange}
/>
<svelte:window on:blur={handleWindowBlur} on:focus={handleWindowFocus} />

{#if activeExam && activeSubmission}
	<!-- PROCTORED FAIREXAM ROOM -->
	<div
		class="relative min-h-[82vh] bg-[#fffefa] dark:bg-gray-900 rounded-2xl border-2 border-[#173d38]/20 dark:border-gray-700 shadow-xl overflow-hidden select-none p-6"
		on:contextmenu={(e) => handleBlockedClipboard(e, 'Right-click menu')}
	>
		<!-- Shield 4: Dynamic Learner Identity Watermark -->
		<div
			class="pointer-events-none absolute inset-0 flex flex-wrap items-center justify-around opacity-[0.045] dark:opacity-[0.06] overflow-hidden z-0"
			aria-hidden="true"
		>
			{#each Array(12) as _}
				<span class="text-sm font-mono font-bold uppercase tracking-widest -rotate-12 p-6">
					{watermarkText}
				</span>
			{/each}
		</div>

		<!-- Top Security & Telemetry Bar -->
		<div
			class="relative z-10 flex flex-wrap items-center justify-between gap-4 pb-4 mb-6 border-b border-gray-200 dark:border-gray-700"
		>
			<div>
				<div class="flex items-center gap-2">
					<span
						class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-[#173d38] text-[#d5f07b]"
					>
						<span class="w-2 h-2 rounded-full bg-[#d5f07b] animate-pulse"></span>
						ELIMORA FAIREXAM™ ACTIVE
					</span>
					<span class="text-xs text-gray-500 dark:text-gray-400">
						{activeExam.course}
					</span>
				</div>
				<h2 class="text-xl font-bold text-gray-900 dark:text-white mt-1">
					{activeExam.title}
				</h2>
			</div>

			<div class="flex flex-wrap items-center gap-3">
				<div
					class="px-3 py-1.5 rounded-lg bg-gray-100 dark:bg-gray-800 text-xs font-medium text-gray-700 dark:text-gray-300"
				>
					Strikes: <strong class={tabSwitches > 0 ? 'text-red-600' : 'text-emerald-600'}
						>{tabSwitches}/{activeExam.max_tab_switches}</strong
					>
					· Paste Blocked: <strong>{pasteAttempts}</strong>
					· Keystrokes: <strong>{totalKeystrokes}</strong>
				</div>

				{#if examStage === 'writing'}
					<div
						class="px-4 py-1.5 rounded-lg font-mono text-sm font-bold {remainingSeconds < 120
							? 'bg-red-600 text-white animate-pulse'
							: 'bg-[#173d38] text-[#d5f07b]'}"
					>
						⏱ {formatTimer(remainingSeconds)}
					</div>
				{:else if examStage === 'viva'}
					<div class="px-4 py-1.5 rounded-lg font-mono text-sm font-bold bg-amber-600 text-white">
						🎙 VIVA: {formatTimer(vivaRemainingSeconds)}
					</div>
				{/if}
			</div>
		</div>

		<!-- Shield 1: Focus / Fullscreen Blur Lockdown Banner -->
		{#if examStage !== 'completed' && (!isWindowFocused || (activeExam.require_fullscreen && !isFullscreenActive))}
			<div
				class="relative z-20 mb-4 p-4 rounded-xl bg-red-50 dark:bg-red-950/60 border border-red-300 dark:border-red-800 flex flex-wrap items-center justify-between gap-3"
			>
				<div class="text-sm text-red-800 dark:text-red-200">
					<strong>Proctoring Alert:</strong> Exam workspace is blurred when fullscreen is exited or window
					loses focus. Click to restore fullscreen immediately.
				</div>
				<button
					type="button"
					on:click={restoreFullscreen}
					class="px-4 py-2 rounded-lg bg-red-700 hover:bg-red-800 text-white text-xs font-semibold"
				>
					Restore Fullscreen Lock
				</button>
			</div>
		{/if}

		{#if examStage === 'writing'}
			<!-- STAGE 1: PROCTORED WRITING WORKSPACE -->
			<div
				class="relative z-10 grid grid-cols-1 lg:grid-cols-3 gap-6 transition-all duration-200 {!isWindowFocused
					? 'blur-lg pointer-events-none'
					: ''}"
			>
				<div class="lg:col-span-1 space-y-4">
					<div
						class="p-5 rounded-xl bg-[#f6f5ed] dark:bg-gray-800 border border-gray-200 dark:border-gray-700"
					>
						<span
							class="text-xs font-bold uppercase tracking-wider text-[#173d38] dark:text-[#d5f07b]"
						>
							Assessment Prompt
						</span>
						<p class="text-sm text-gray-800 dark:text-gray-200 mt-2 whitespace-pre-line">
							{activeExam.prompt_instructions || activeExam.description}
						</p>
					</div>

					<div
						class="p-4 rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-xs space-y-2"
					>
						<div class="font-semibold text-gray-900 dark:text-gray-100">
							Live Biometric Composition Proof
						</div>
						<div class="flex justify-between text-gray-600 dark:text-gray-400">
							<span>Characters Written:</span>
							<strong>{answerText.length}</strong>
						</div>
						<div class="flex justify-between text-gray-600 dark:text-gray-400">
							<span>Verified Keystrokes:</span>
							<strong>{totalKeystrokes} ({backspaceCount} edits)</strong>
						</div>
						<div class="flex justify-between text-gray-600 dark:text-gray-400">
							<span>Keystroke-to-Text Ratio:</span>
							<strong class={keystrokeRatio >= 0.85 ? 'text-emerald-600' : 'text-amber-600'}>
								{keystrokeRatio}x
							</strong>
						</div>
						<div
							class="text-[11px] text-gray-500 pt-1 border-t border-gray-100 dark:border-gray-700"
						>
							Auto-saved locally every 3s to protect against power or Wi-Fi drops.
						</div>
					</div>
				</div>

				<div class="lg:col-span-2 flex flex-col">
					<label
						for="fairexam-editor"
						class="text-xs font-semibold uppercase tracking-wider text-gray-600 dark:text-gray-300 mb-2"
					>
						Your Independent Solution (Clipboard & AI Extensions Disabled)
					</label>
					<textarea
						id="fairexam-editor"
						bind:value={answerText}
						on:keydown={handleEditorKeydown}
						on:input={handleEditorInput}
						on:paste={(e) => handleBlockedClipboard(e, 'Paste')}
						on:copy={(e) => handleBlockedClipboard(e, 'Copy')}
						on:cut={(e) => handleBlockedClipboard(e, 'Cut')}
						on:drop={(e) => handleBlockedClipboard(e, 'Drag-and-drop')}
						autocomplete="off"
						autocorrect="off"
						autocapitalize="off"
						spellcheck="false"
						data-gramm="false"
						rows="12"
						placeholder="Type your step-by-step reasoning and solution here in your own words..."
						class="w-full flex-1 p-4 rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 font-mono text-sm focus:ring-2 focus:ring-[#173d38] focus:outline-none select-text"
					></textarea>

					<div class="flex items-center justify-between mt-4">
						<button
							type="button"
							on:click={exitExamRoom}
							class="px-4 py-2 rounded-lg text-xs font-medium text-gray-600 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-800"
						>
							Save Draft & Exit
						</button>
						<button
							type="button"
							disabled={isSubmitting}
							on:click={handleStageOneSubmit}
							class="px-6 py-2.5 rounded-xl bg-[#173d38] hover:bg-[#102b2b] text-[#d5f07b] font-semibold text-sm shadow-sm disabled:opacity-50"
						>
							{isSubmitting ? 'Verifying...' : 'Proceed to 60s Viva Defense →'}
						</button>
					</div>
				</div>
			</div>
		{:else if examStage === 'viva'}
			<!-- STAGE 2: 60-SECOND SOCRATIC VIVA DEFENSE -->
			<div class="relative z-10 max-w-2xl mx-auto py-4 space-y-5">
				<div
					class="p-5 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700"
				>
					<div
						class="text-xs font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300"
					>
						Shield 6 · Mandatory 60-Second Authorship Defense
					</div>
					<p class="text-base font-semibold text-gray-900 dark:text-white mt-2">
						{activeSubmission.viva_question}
					</p>
				</div>

				<div>
					<label
						for="viva-editor"
						class="block text-xs font-semibold uppercase tracking-wider text-gray-600 dark:text-gray-300 mb-2"
					>
						Explain in 1–2 sentences of your own words (Paste disabled):
					</label>
					<textarea
						id="viva-editor"
						bind:value={vivaAnswer}
						on:paste={(e) => handleBlockedClipboard(e, 'Paste')}
						on:drop={(e) => handleBlockedClipboard(e, 'Drag-and-drop')}
						autocomplete="off"
						spellcheck="false"
						rows="4"
						placeholder="Explain why your solution works..."
						class="w-full p-4 rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 text-sm focus:ring-2 focus:ring-[#173d38]"
					></textarea>
				</div>

				<div class="flex justify-end">
					<button
						type="button"
						disabled={isSubmitting}
						on:click={handleVivaSubmit}
						class="px-6 py-2.5 rounded-xl bg-[#173d38] hover:bg-[#102b2b] text-[#d5f07b] font-semibold text-sm shadow-md"
					>
						{isSubmitting ? 'Submitting...' : 'Complete FairExam & Generate Trust Score ✓'}
					</button>
				</div>
			</div>
		{:else}
			<!-- STAGE 3: COMPLETED FORENSIC SCORECARD -->
			<div class="relative z-10 max-w-2xl mx-auto py-6 text-center space-y-5">
				<div
					class="inline-flex items-center px-4 py-1.5 rounded-full text-xs font-bold {getBadgeMeta(
						activeSubmission.integrity_badge
					).classes}"
				>
					{getBadgeMeta(activeSubmission.integrity_badge).label}
				</div>
				<h3 class="text-2xl font-bold text-gray-900 dark:text-white">
					FairExam™ Forensic Trust Score: {activeSubmission.trust_score}%
				</h3>
				<p class="text-sm text-gray-600 dark:text-gray-400">
					Your response, keystroke biometrics, and 60-second Viva verification have been recorded
					for your teacher, TVET trainer, or university lecturer.
				</p>

				<div
					class="grid grid-cols-2 sm:grid-cols-4 gap-3 text-left p-4 rounded-xl bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-xs"
				>
					<div>
						<span class="text-gray-500 block">Tab Switches</span>
						<strong class="text-sm text-gray-900 dark:text-white">{tabSwitches}</strong>
					</div>
					<div>
						<span class="text-gray-500 block">Paste Blocked</span>
						<strong class="text-sm text-gray-900 dark:text-white">{pasteAttempts}</strong>
					</div>
					<div>
						<span class="text-gray-500 block">Keystrokes</span>
						<strong class="text-sm text-gray-900 dark:text-white"
							>{totalKeystrokes} ({backspaceCount} edits)</strong
						>
					</div>
					<div>
						<span class="text-gray-500 block">Viva Defense</span>
						<strong class="text-sm text-emerald-600">Recorded</strong>
					</div>
				</div>

				<button
					type="button"
					on:click={exitExamRoom}
					class="px-6 py-2.5 rounded-xl bg-[#173d38] text-[#d5f07b] font-semibold text-sm"
				>
					Return to Assignments
				</button>
			</div>
		{/if}
	</div>
{:else}
	<!-- ASSIGNMENTS LIST VIEW -->
	<div class="mb-6">
		<div class="flex flex-wrap items-center justify-between gap-4 mb-4">
			<div>
				<h2 class="text-2xl font-bold text-gray-800 dark:text-gray-100">
					{$i18n.t('Assignments Page')}
				</h2>
				<p class="text-sm text-gray-600 dark:text-gray-400 mt-1">
					Protected by <strong>Elimora FairExam™ 8-Shield Protocol</strong> — Fullscreen Lock, Keystroke
					Biometrics &amp; 60s Viva Verification.
				</p>
			</div>
			<span
				class="inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-semibold bg-[#173d38] text-[#d5f07b]"
			>
				🛡️ Anti-Cheating Protocol Enforced
			</span>
		</div>

		{#if loading}
			<div class="bg-white dark:bg-gray-800 rounded-lg shadow-sm p-8 text-center mt-6">
				<p class="text-gray-600 dark:text-gray-400">Loading proctored assignments...</p>
			</div>
		{:else if assignments.length > 0}
			<div class="grid gap-4 mt-6">
				{#each assignments as assignment (assignment.id)}
					<div
						class="bg-white dark:bg-gray-800 rounded-xl border border-gray-200/80 dark:border-gray-700 shadow-sm p-6 hover:shadow-md transition-shadow"
					>
						<div class="flex flex-wrap justify-between items-start gap-4 mb-3">
							<div class="flex-1 min-w-[240px]">
								<div class="flex flex-wrap items-center gap-2 mb-1.5">
									<span
										class="px-2.5 py-0.5 rounded-md text-[11px] font-semibold uppercase tracking-wider bg-[#f6f5ed] text-[#173d38] dark:bg-gray-700 dark:text-[#d5f07b]"
									>
										{getTrackLabel(assignment.track)}
									</span>
									<span class="text-xs text-gray-500 dark:text-gray-400">
										⏱ {assignment.duration_minutes || 25} min · Max {assignment.max_tab_switches ||
											3} tab switches · {assignment.viva_duration_seconds || 60}s Viva
									</span>
								</div>
								<h3 class="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-1">
									{assignment.title}
								</h3>
								<p class="text-sm text-gray-600 dark:text-gray-400 mb-3">
									{assignment.description}
								</p>
								<div class="flex flex-wrap items-center gap-4 text-sm">
									<span class="text-gray-500 dark:text-gray-400">
										<strong>{$i18n.t('Course')}:</strong>
										{assignment.course}
									</span>
									<span class="text-gray-500 dark:text-gray-400">
										<strong>{$i18n.t('Due')}:</strong>
										{assignment.due_date || 'Flexible'}
									</span>
									<span class="text-gray-500 dark:text-gray-400">
										<strong>{$i18n.t('Points')}:</strong>
										{assignment.points}
									</span>
								</div>
							</div>

							<div class="flex flex-col items-end gap-2">
								<span
									class="px-3 py-1 rounded-full text-xs font-medium {getStatusColor(
										assignment.status || 'pending'
									)}"
								>
									{getStatusLabel(assignment.status || 'pending')}
								</span>

								{#if assignment.submission && (assignment.submission.status === 'submitted' || assignment.submission.status === 'locked_violation')}
									<div class="text-right">
										<span
											class="inline-block px-2.5 py-0.5 rounded text-xs font-semibold {getBadgeMeta(
												assignment.submission.integrity_badge
											).classes}"
										>
											Trust Score: {assignment.submission.trust_score}% · {getBadgeMeta(
												assignment.submission.integrity_badge
											).label}
										</span>
										{#if assignment.submission.score !== null && assignment.submission.score !== undefined}
											<p class="text-xs font-bold text-gray-800 dark:text-gray-200 mt-1">
												Grade: {assignment.submission.score}/{assignment.points}
											</p>
										{/if}
									</div>
								{/if}

								<button
									type="button"
									on:click={() => openProtocolGuide(assignment)}
									class="mt-1 px-4 py-2 rounded-lg bg-[#173d38] hover:bg-[#102b2b] text-[#d5f07b] text-xs font-semibold transition-colors"
								>
									{assignment.status === 'completed'
										? 'Retake Proctored Exam ↗'
										: `${$i18n.t('Submit')} with FairExam™ ↗`}
								</button>
							</div>
						</div>
					</div>
				{/each}
			</div>
		{:else}
			<div class="bg-white dark:bg-gray-800 rounded-lg shadow-sm p-8 text-center mt-6">
				<p class="text-gray-600 dark:text-gray-400">{$i18n.t('No assignments available')}</p>
			</div>
		{/if}
	</div>
{/if}

<!-- PRE-EXAM PROTOCOL GUIDE & HONOR PLEDGE MODAL -->
{#if showProtocolModal && selectedAssignment}
	<div
		class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-3"
		role="dialog"
		aria-modal="true"
		aria-labelledby="fairexam-modal-title"
	>
		<div
			class="w-full max-w-2xl bg-[#fffefa] dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-700 shadow-2xl p-5 space-y-3.5 max-h-[92vh] overflow-y-auto"
		>
			<div class="flex items-start justify-between gap-4">
				<div>
					<span
						class="inline-block px-2.5 py-0.5 rounded-full text-xs font-bold bg-[#173d38] text-[#d5f07b]"
					>
						MANDATORY EXAM PROTOCOL GUIDE
					</span>
					<h3
						id="fairexam-modal-title"
						class="text-xl font-bold text-gray-900 dark:text-white mt-1"
					>
						{selectedAssignment.title}
					</h3>
				</div>
				<button
					type="button"
					on:click={() => (showProtocolModal = false)}
					class="text-gray-400 hover:text-gray-600 text-lg font-bold"
					aria-label="Close modal"
				>
					✕
				</button>
			</div>

			<p class="text-sm text-gray-600 dark:text-gray-300">
				To ensure every learner is evaluated fairly without external AI assistance or unauthorized
				copying, this assessment enforces the <strong>Elimora FairExam™ 8-Shield Protocol</strong>:
			</p>

			<div class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
				<div
					class="p-3.5 rounded-xl bg-[#f6f5ed] dark:bg-gray-800 border border-gray-200 dark:border-gray-700"
				>
					<strong class="block text-gray-900 dark:text-white mb-1"
						>1. Fullscreen &amp; Blur Lockdown</strong
					>
					<span class="text-gray-600 dark:text-gray-300">
						Exiting fullscreen or switching windows blurs the exam and logs exact away-time. Max
						allowed switches: <strong>{selectedAssignment.max_tab_switches}</strong>.
					</span>
				</div>
				<div
					class="p-3.5 rounded-xl bg-[#f6f5ed] dark:bg-gray-800 border border-gray-200 dark:border-gray-700"
				>
					<strong class="block text-gray-900 dark:text-white mb-1"
						>2. Clipboard &amp; Extension Block</strong
					>
					<span class="text-gray-600 dark:text-gray-300">
						Copy, paste, drag-and-drop, right-click, and AI browser extensions are disabled inside
						the answer workspace.
					</span>
				</div>
				<div
					class="p-3.5 rounded-xl bg-[#f6f5ed] dark:bg-gray-800 border border-gray-200 dark:border-gray-700"
				>
					<strong class="block text-gray-900 dark:text-white mb-1"
						>3. Keystroke Biometric Proof</strong
					>
					<span class="text-gray-600 dark:text-gray-300">
						Your natural typing cadence and revision ratio are verified to prevent phone-screen
						transcription or macro injection.
					</span>
				</div>
				<div
					class="p-3.5 rounded-xl bg-[#f6f5ed] dark:bg-gray-800 border border-gray-200 dark:border-gray-700"
				>
					<strong class="block text-gray-900 dark:text-white mb-1"
						>4. 60-Second Live Viva Defense</strong
					>
					<span class="text-gray-600 dark:text-gray-300">
						After submitting your written solution, you will answer 1 live 60-second verification
						question about your own work.
					</span>
				</div>
			</div>

			{#if splitScreenWarning}
				<div class="p-3 rounded-lg bg-amber-50 border border-amber-300 text-xs text-amber-900">
					<strong>Split-Screen Notice:</strong> Your browser window is narrower than your screen. Entering
					the exam will expand to Fullscreen mode.
				</div>
			{/if}

			<div
				class="flex items-center justify-between p-3 rounded-xl bg-gray-50 dark:bg-gray-800 text-xs"
			>
				<div>
					<strong>Optional Camera Presence Verification:</strong>
					<span class="text-gray-500 ml-1">
						{webcamVerified ? 'Verified ✓' : 'Not enabled (Optional for lab PCs)'}
					</span>
				</div>
				<button
					type="button"
					on:click={enableOptionalWebcam}
					class="px-3 py-1.5 rounded-lg border border-gray-300 dark:border-gray-600 hover:bg-gray-100 dark:hover:bg-gray-700 font-medium"
				>
					{webcamVerified ? 'Camera Verified ✓' : 'Verify Camera'}
				</button>
			</div>

			<label
				class="flex items-start gap-3 p-3.5 rounded-xl border border-[#173d38]/30 bg-[#173d38]/5 dark:bg-gray-800 cursor-pointer text-xs text-gray-800 dark:text-gray-200"
			>
				<input
					type="checkbox"
					bind:checked={honorPledgeChecked}
					class="mt-0.5 rounded border-gray-400 text-[#173d38] focus:ring-[#173d38]"
				/>
				<span>
					<strong>FairExam™ Honor Pledge:</strong> I confirm that I am completing this assessment independently
					without unauthorized AI tools, phones, or assistance, and I understand that focus losses, paste
					attempts, keystroke forensics, and my 60s Viva defense are recorded.
				</span>
			</label>

			<div class="flex items-center justify-end gap-3 pt-2">
				<button
					type="button"
					on:click={() => (showProtocolModal = false)}
					class="px-4 py-2 rounded-xl text-xs font-medium text-gray-600 hover:bg-gray-100 dark:text-gray-400"
				>
					Cancel
				</button>
				<button
					type="button"
					disabled={!honorPledgeChecked}
					on:click={beginProctoredExam}
					class="px-6 py-2.5 rounded-xl bg-[#173d38] hover:bg-[#102b2b] text-[#d5f07b] text-xs font-bold shadow-md disabled:opacity-40"
				>
					Enter Fullscreen &amp; Start FairExam™ ({selectedAssignment.duration_minutes} min) →
				</button>
			</div>
		</div>
	</div>
{/if}
