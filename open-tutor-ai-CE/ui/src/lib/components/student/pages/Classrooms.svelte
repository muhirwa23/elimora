<!-- Classrooms.svelte -->
<script lang="ts">
	import { getContext } from 'svelte';
	import { goto } from '$app/navigation';
	import { toast } from 'svelte-sonner';
	import { settings, showOverview, showControls } from '$lib/stores';
	import type { Writable } from 'svelte/store';

	interface I18n {
		t: (key: string) => string;
	}
	const i18n = getContext<Writable<I18n>>('i18n');

	let classCodeInput = '';
	let selectedPersonaId: string = ($settings as any)?.selectedAvatarId || 'The Scholar';

	interface TeacherPersona {
		id: string;
		name: string;
		badge: string;
		curriculumFit: string;
		description: string;
		accentClass: string;
		borderClass: string;
	}

	const teacherPersonas: TeacherPersona[] = [
		{
			id: 'The Scholar',
			name: 'The Scholar',
			badge: 'Analytical & Methodical',
			curriculumFit: 'Cambridge A-Level Math (9709), Physics (9702) & REB S4–S6 PCM',
			description:
				'Step-by-step mathematical derivations, rigorous proofs, and structured scientific explanations.',
			accentClass: 'from-blue-600 to-indigo-700',
			borderClass: 'border-blue-500/40'
		},
		{
			id: 'The Mentor',
			name: 'The Mentor',
			badge: 'Warm & Socratic',
			curriculumFit: 'Cambridge IGCSE Sciences, IB MYP & REB S1–S3 O-Level',
			description:
				'Patient guided discovery that builds confidence with hints, analogies, and supportive scaffolding.',
			accentClass: 'from-amber-500 to-orange-600',
			borderClass: 'border-amber-500/40'
		},
		{
			id: 'The Coach',
			name: 'The Coach',
			badge: 'Exam & Mark-Scheme Focused',
			curriculumFit: 'IGCSE / A-Level Past Papers, IB DP Exams & NESA S3/S6 Prep',
			description:
				'Energetic, goal-oriented timed practice focused on command words, rubric keywords, and exam speed.',
			accentClass: 'from-emerald-600 to-teal-700',
			borderClass: 'border-emerald-500/40'
		},
		{
			id: 'The Innovator',
			name: 'The Innovator',
			badge: 'Critical Inquiry & TOK',
			curriculumFit: 'IB Theory of Knowledge (TOK), Extended Essay & Global Perspectives',
			description:
				'Thought-provoking counter-arguments, real-world Rwandan case studies, and cross-disciplinary connections.',
			accentClass: 'from-purple-600 to-rose-600',
			borderClass: 'border-purple-500/40'
		}
	];

	interface LearningStudioMode {
		id: string;
		title: string;
		subtitle: string;
		badge: string;
		description: string;
		highSchoolUseCase: string;
		ctaLabel: string;
		action: () => void;
	}

	const learningStudioModes: LearningStudioMode[] = [
		{
			id: '3d-avatar-classroom',
			title: '3D Virtual Classroom & Oral Viva',
			subtitle: 'Spoken Chalkboard Lessons & Language Fluency',
			badge: 'Voice + 3D Avatar',
			description:
				'Step inside an interactive 3D high school classroom where your AI teacher speaks aloud with lip-sync and writes key concepts on the board.',
			highSchoolUseCase:
				'Ideal for IB Individual Oral (IO), IGCSE French/English Speaking, and Socratic Viva defense.',
			ctaLabel: 'Enter 3D Classroom',
			action: () => launchAvatarClassroom(selectedPersonaId)
		},
		{
			id: 'paired-responses',
			title: 'Critical Thinking Paired-Response Arena',
			subtitle: '"Be the Examiner" Dual-Model Critique',
			badge: 'IB TOK & Global Perspectives',
			description:
				'Compare two AI explanations side-by-side, spot logical fallacies or missing mark-scheme steps, and justify which response is stronger.',
			highSchoolUseCase:
				'Trains high school students to critically evaluate AI instead of blindly copy-pasting.',
			ctaLabel: 'Launch Critique Arena',
			action: () => goto('/paired-responses')
		},
		{
			id: 'python-stem-lab',
			title: 'In-Browser Python & Science Simulation Lab',
			subtitle: 'Zero-Setup WebAssembly Pyodide + Interactive Artifacts',
			badge: 'IGCSE / A-Level CS & STEM',
			description:
				'Write and run Python (NumPy, Matplotlib, SymPy) directly in the browser offline or online, alongside interactive HTML/SVG physics and chemistry diagrams.',
			highSchoolUseCase:
				'Built for Cambridge IGCSE/A-Level Computer Science (0478/9618) and REB S4–S6 MPC.',
			ctaLabel: 'Open STEM & Python Lab',
			action: () => launchStemLab()
		},
		{
			id: 'concept-mindmap',
			title: 'Visual Concept Mind-Map Tree',
			subtitle: 'Branching Non-Linear Revision Graph',
			badge: 'Visual Learners',
			description:
				'Turn any study session into an interactive node graph. Branch off at any step to explore proofs, analogies, or past-paper variations.',
			highSchoolUseCase:
				'Perfect for mapping complex Biology pathways, History timelines, and Chemistry reactions.',
			ctaLabel: 'Open Mind-Map Studio',
			action: () => launchMindMapStudio()
		},
		{
			id: 'vark-micro-lesson',
			title: '25-Min VARK Micro-Lesson & 5-Q Quiz',
			subtitle: '1 Concept Per Session + Spaced Repetition',
			badge: 'Adaptive Mastery',
			description:
				'Create a personalized study support tailored to Visual, Auditory, Kinesthetic, or Reading/Writing styles with an automatic 5-question mastery check.',
			highSchoolUseCase:
				'Covers 3 current-lesson questions + 2 spaced-repetition review questions per session.',
			ctaLabel: 'Create Study Support',
			action: () => goto('/student/support/create')
		},
		{
			id: 'fairexam-room',
			title: '8-Shield FairExam™ Assessment Room',
			subtitle: 'Tamper-Proof Coursework & Socratic Viva Voce',
			badge: 'Verified Integrity',
			description:
				'Complete teacher-assigned high school coursework in a distraction-locked environment followed by an instant 2-question Viva Voce check.',
			highSchoolUseCase:
				'Proves authentic mastery to teachers and parents with SHA-256 behavioral telemetry.',
			ctaLabel: 'Open FairExam™ Room',
			action: () => goto('/student/assignments')
		}
	];

	interface HighSchoolCohort {
		id: string;
		code: string;
		title: string;
		curriculumTrack: string;
		gradeLevel: string;
		teacherName: string;
		personaId: string;
		activeStudents: number;
		masteryProgress: number;
		nextTopic: string;
	}

	let enrolledCohorts: HighSchoolCohort[] = [
		{
			id: 'cohort-cambridge-stem',
			code: 'CAMB-9709',
			title: 'Cambridge AS & A-Level Mathematics & Physics',
			curriculumTrack: 'Cambridge International (9709 / 9702)',
			gradeLevel: 'Year 12–13 (A-Level)',
			teacherName: 'Mr. Jean-Paul Habimana',
			personaId: 'The Scholar',
			activeStudents: 28,
			masteryProgress: 78,
			nextTopic: 'Differential Equations & Kinematics'
		},
		{
			id: 'cohort-ib-dp',
			code: 'IB-TOK26',
			title: 'IB Diploma Biology HL & Theory of Knowledge (TOK)',
			curriculumTrack: 'IB Diploma Programme (DP)',
			gradeLevel: 'DP Year 1–2 (Grade 11–12)',
			teacherName: 'Ms. Claire Uwamahoro',
			personaId: 'The Innovator',
			activeStudents: 22,
			masteryProgress: 84,
			nextTopic: 'Cellular Energetics & Scientific Knowledge Claims'
		},
		{
			id: 'cohort-igcse-cs',
			code: 'IGCSE-0478',
			title: 'Cambridge IGCSE Computer Science & Python Lab',
			curriculumTrack: 'Cambridge IGCSE (0478)',
			gradeLevel: 'Year 10–11 (IGCSE)',
			teacherName: 'Eng. Eric Ndayisaba',
			personaId: 'The Coach',
			activeStudents: 32,
			masteryProgress: 71,
			nextTopic: '2D Arrays, Trace Tables & Algorithm Design'
		},
		{
			id: 'cohort-reb-s6',
			code: 'REB-S6PCM',
			title: 'REB Senior 6 PCM & NESA National Exam Prep',
			curriculumTrack: 'REB Competence-Based Curriculum (CBC)',
			gradeLevel: 'Senior 6 (S6 A-Level)',
			teacherName: 'Mr. Théogène Mugisha',
			personaId: 'The Mentor',
			activeStudents: 36,
			masteryProgress: 69,
			nextTopic: 'Electromagnetic Induction & Organic Synthesis'
		}
	];

	function selectPersona(personaId: string) {
		selectedPersonaId = personaId;
		settings.update((s) => ({
			...s,
			selectedAvatarId: personaId,
			avatarEnabled: true
		}));
		toast.success(`Selected ${personaId} as your High School AI Teacher persona`);
	}

	function launchAvatarClassroom(personaId: string) {
		selectPersona(personaId);
		goto('/avatar-talk');
	}

	function launchSocraticSession(personaId: string) {
		selectPersona(personaId);
		goto('/student/chat');
	}

	function launchStemLab() {
		showControls.set(true);
		goto('/student/chat');
	}

	function launchMindMapStudio() {
		showControls.set(true);
		showOverview.set(true);
		goto('/student/chat');
	}

	function handleJoinClassroom() {
		const trimmed = classCodeInput.trim().toUpperCase();
		if (!trimmed) {
			toast.error('Please enter a High School classroom code from your teacher');
			return;
		}

		if (trimmed === '0000') {
			goto('/student/chat');
			return;
		}

		const existing = enrolledCohorts.find((c) => c.code === trimmed);
		if (existing) {
			toast.info(`You are already enrolled in ${existing.title}`);
			classCodeInput = '';
			return;
		}

		const newCohort: HighSchoolCohort = {
			id: `cohort-${Date.now()}`,
			code: trimmed,
			title: `High School Honours Cohort (${trimmed})`,
			curriculumTrack: 'Cambridge IGCSE / IB / REB High School Track',
			gradeLevel: 'High School Cohort',
			teacherName: 'Assigned Subject Teacher',
			personaId: selectedPersonaId,
			activeStudents: 24,
			masteryProgress: 10,
			nextTopic: 'Unit 1 Foundation & Diagnostic Quiz'
		};

		enrolledCohorts = [newCohort, ...enrolledCohorts];
		classCodeInput = '';
		toast.success(`Joined High School classroom ${trimmed} successfully!`);
	}
</script>

<div class="space-y-8 pb-10">
	<!-- Hero Header & High School Classroom Code Bar -->
	<div
		class="rounded-2xl bg-gradient-to-r from-slate-900 via-indigo-950 to-emerald-950 text-white p-6 md:p-8 shadow-xl border border-indigo-500/20"
	>
		<div class="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
			<div class="max-w-2xl">
				<div
					class="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/20 border border-emerald-400/30 text-emerald-300 text-xs font-semibold uppercase tracking-wider mb-3"
				>
					<span>High School Multi-Modal Learning Studio</span>
					<span>•</span>
					<span>Cambridge • IB • REB S1–S6</span>
				</div>
				<h1 class="text-2xl md:text-3xl font-bold tracking-tight text-white">
					{$i18n.t('My High School Classrooms & 6-Mode Learning Studio')}
				</h1>
				<p class="mt-2 text-sm md:text-base text-slate-200 leading-relaxed">
					Every high school student learns differently. Choose your AI Teacher persona, step into
					the 3D Spoken Classroom, test critical thinking in the Paired-Response Arena, run Python &
					science simulations in-browser, or join your school cohort below.
				</p>
			</div>

			<!-- Join Classroom by Code Box -->
			<div
				class="bg-white/10 backdrop-blur-md border border-white/15 rounded-xl p-4 w-full lg:w-96"
			>
				<label
					for="hs-class-code-input"
					class="block text-xs font-semibold uppercase tracking-wider text-indigo-200 mb-2"
				>
					Join High School Classroom by Teacher Code
				</label>
				<div class="flex gap-2">
					<input
						id="hs-class-code-input"
						type="text"
						bind:value={classCodeInput}
						placeholder="e.g. CAMB-9709 or IB-TOK26"
						class="flex-1 px-3 py-2 rounded-lg bg-slate-900/80 border border-slate-600 text-white placeholder-slate-400 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-400"
						on:keydown={(e) => e.key === 'Enter' && handleJoinClassroom()}
					/>
					<button
						type="button"
						on:click={handleJoinClassroom}
						class="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm transition whitespace-nowrap"
					>
						Join Class
					</button>
				</div>
				<p class="text-[11px] text-slate-300 mt-1.5">
					Supports Cambridge IGCSE/A-Level, IB MYP/DP, and REB S1–S6 school codes.
				</p>
			</div>
		</div>
	</div>

	<!-- Section 1: 4 High School AI Teacher Personas -->
	<div>
		<div class="flex flex-col sm:flex-row sm:items-end justify-between mb-4 gap-2">
			<div>
				<h2 class="text-xl font-bold text-gray-900 dark:text-white">
					1. Choose Your High School AI Teacher Persona
				</h2>
				<p class="text-sm text-gray-600 dark:text-gray-400">
					Select the teaching style that matches your high school subject and personal learning
					preference.
				</p>
			</div>
			<span
				class="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-200"
			>
				Active Persona: {selectedPersonaId}
			</span>
		</div>

		<div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
			{#each teacherPersonas as persona (persona.id)}
				<div
					class={`rounded-xl border p-5 transition-all flex flex-col justify-between bg-white dark:bg-gray-800 shadow-sm hover:shadow-md ${
						selectedPersonaId === persona.id
							? 'ring-2 ring-indigo-600 dark:ring-indigo-400 border-indigo-500'
							: 'border-gray-200 dark:border-gray-700'
					}`}
				>
					<div>
						<div class="flex items-center justify-between gap-2 mb-3">
							<span
								class={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold text-white bg-gradient-to-r ${persona.accentClass}`}
							>
								{persona.badge}
							</span>
							{#if selectedPersonaId === persona.id}
								<span class="text-xs font-bold text-indigo-600 dark:text-indigo-400">
									✓ Active
								</span>
							{/if}
						</div>

						<h3 class="text-lg font-bold text-gray-900 dark:text-white mb-1">{persona.name}</h3>
						<p class="text-xs font-medium text-indigo-600 dark:text-indigo-300 mb-2">
							{persona.curriculumFit}
						</p>
						<p class="text-xs text-gray-600 dark:text-gray-300 leading-relaxed mb-4">
							{persona.description}
						</p>
					</div>

					<div class="flex flex-col gap-2 pt-3 border-t border-gray-100 dark:border-gray-700">
						<button
							type="button"
							on:click={() => launchAvatarClassroom(persona.id)}
							class="w-full px-3 py-2 rounded-lg text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 transition"
						>
							Enter 3D Classroom with {persona.name}
						</button>
						<button
							type="button"
							on:click={() => launchSocraticSession(persona.id)}
							class="w-full px-3 py-1.5 rounded-lg text-xs font-medium text-gray-700 dark:text-gray-200 bg-gray-100 dark:bg-gray-700 hover:bg-gray-200 dark:hover:bg-gray-600 transition"
						>
							Start Guided Study Chat
						</button>
					</div>
				</div>
			{/each}
		</div>
	</div>

	<!-- Section 2: 6 Ways of Learning Studio Launchpad -->
	<div>
		<div class="mb-4">
			<h2 class="text-xl font-bold text-gray-900 dark:text-white">
				2. Six Core Ways of Learning (Beyond Standard Chat)
			</h2>
			<p class="text-sm text-gray-600 dark:text-gray-400">
				Switch between spoken 3D lessons, dual-model critical thinking, in-browser Python/science
				labs, visual mind-maps, 25-minute micro-lessons, and FairExam™ assessments.
			</p>
		</div>

		<div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
			{#each learningStudioModes as mode (mode.id)}
				<div
					class="rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-5 shadow-sm hover:shadow-md transition flex flex-col justify-between"
				>
					<div>
						<div class="flex items-center justify-between gap-2 mb-2">
							<span
								class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200"
							>
								{mode.badge}
							</span>
						</div>
						<h3 class="text-base font-bold text-gray-900 dark:text-white">{mode.title}</h3>
						<p class="text-xs font-medium text-indigo-600 dark:text-indigo-300 mt-0.5 mb-2">
							{mode.subtitle}
						</p>
						<p class="text-xs text-gray-600 dark:text-gray-300 leading-relaxed mb-3">
							{mode.description}
						</p>
						<div
							class="rounded-lg bg-gray-50 dark:bg-gray-900/60 p-2.5 border border-gray-100 dark:border-gray-700/70 mb-4"
						>
							<p class="text-[11px] text-gray-700 dark:text-gray-300">
								<strong class="font-semibold text-gray-900 dark:text-white"
									>High School Value:</strong
								>
								{mode.highSchoolUseCase}
							</p>
						</div>
					</div>

					<button
						type="button"
						on:click={mode.action}
						class="w-full px-4 py-2.5 rounded-lg text-xs font-semibold text-white bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 transition shadow-sm"
					>
						{mode.ctaLabel} →
					</button>
				</div>
			{/each}
		</div>
	</div>

	<!-- Section 3: Enrolled High School Cohort Classrooms -->
	<div>
		<div class="flex flex-col sm:flex-row sm:items-center justify-between mb-4 gap-2">
			<div>
				<h2 class="text-xl font-bold text-gray-900 dark:text-white">
					3. My Enrolled High School Classrooms ({enrolledCohorts.length})
				</h2>
				<p class="text-sm text-gray-600 dark:text-gray-400">
					Your active International (Cambridge IGCSE/A-Level, IB Diploma) and REB Secondary School
					subject cohorts.
				</p>
			</div>
		</div>

		<div class="grid grid-cols-1 lg:grid-cols-2 gap-5">
			{#each enrolledCohorts as cohort (cohort.id)}
				<div
					class="rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-5 shadow-sm flex flex-col justify-between"
				>
					<div>
						<div class="flex flex-wrap items-center justify-between gap-2 mb-2">
							<span
								class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-200"
							>
								{cohort.curriculumTrack}
							</span>
							<span
								class="inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-mono font-semibold bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-200"
							>
								Code: {cohort.code}
							</span>
						</div>

						<h3 class="text-lg font-bold text-gray-900 dark:text-white mb-1">{cohort.title}</h3>
						<p class="text-xs text-gray-500 dark:text-gray-400 mb-3">
							{cohort.gradeLevel} • Teacher:
							<strong class="text-gray-700 dark:text-gray-200">{cohort.teacherName}</strong>
							• AI Co-Teacher:
							<strong class="text-indigo-600 dark:text-indigo-300">{cohort.personaId}</strong>
						</p>

						<!-- Mastery Progress Bar -->
						<div class="mb-3">
							<div class="flex justify-between text-xs mb-1">
								<span class="font-medium text-gray-600 dark:text-gray-300"
									>Term Syllabus Mastery</span
								>
								<span class="font-bold text-emerald-600 dark:text-emerald-400"
									>{cohort.masteryProgress}%</span
								>
							</div>
							<div class="w-full h-2 bg-gray-200 dark:bg-gray-700 rounded-full overflow-hidden">
								<div
									class="h-full bg-gradient-to-r from-indigo-500 to-emerald-500 rounded-full"
									style={`width: ${cohort.masteryProgress}%`}
								></div>
							</div>
						</div>

						<p class="text-xs text-gray-600 dark:text-gray-300 mb-4">
							<span class="font-semibold text-gray-800 dark:text-gray-200">Next Focus Topic:</span>
							{cohort.nextTopic}
						</p>
					</div>

					<div class="flex flex-wrap gap-2 pt-3 border-t border-gray-100 dark:border-gray-700">
						<button
							type="button"
							on:click={() => goto('/student/supports')}
							class="px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white transition"
						>
							Study Supports
						</button>
						<button
							type="button"
							on:click={() => launchAvatarClassroom(cohort.personaId)}
							class="px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white transition"
						>
							3D Voice Classroom
						</button>
						<button
							type="button"
							on:click={() => goto('/student/assignments')}
							class="px-3 py-1.5 rounded-lg text-xs font-semibold bg-gray-100 dark:bg-gray-700 hover:bg-gray-200 dark:hover:bg-gray-600 text-gray-800 dark:text-gray-200 transition"
						>
							FairExam™ Tasks
						</button>
					</div>
				</div>
			{/each}
		</div>
	</div>
</div>
