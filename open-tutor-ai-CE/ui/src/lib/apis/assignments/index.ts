import { TUTOR_API_BASE_URL } from '$lib/constants';

export interface ViolationLogItem {
	event_type: string;
	away_ms: number;
	detail: string;
	timestamp: string;
}

export interface AssignmentSubmission {
	id: string;
	assignment_id: string;
	user_id: string;
	learner_name?: string;
	learner_email?: string;
	status: 'in_progress' | 'viva_pending' | 'submitted' | 'locked_violation';
	started_at: string;
	submitted_at?: string;
	viva_submitted_at?: string;
	answer_text?: string;
	viva_question?: string;
	viva_answer?: string;
	tab_switches: number;
	fullscreen_exits: number;
	paste_attempts: number;
	away_duration_ms: number;
	total_keystrokes: number;
	backspace_count: number;
	keystroke_ratio: number;
	synthetic_input_detected: boolean;
	webcam_verified: boolean;
	time_spent_seconds: number;
	violation_log: ViolationLogItem[];
	trust_score: number;
	integrity_badge: 'verified_clean' | 'flagged_review' | 'protocol_violated';
	score?: number | null;
	teacher_feedback?: string | null;
	assignment_title?: string;
	assignment_course?: string;
	assignment_points?: number;
}

export interface AssignmentItem {
	id: string;
	creator_id: string;
	title: string;
	description?: string;
	course?: string;
	subject?: string;
	track: 'workforce' | 'academic';
	points: number;
	due_date?: string;
	duration_minutes: number;
	require_fullscreen: boolean;
	block_clipboard: boolean;
	require_webcam: boolean;
	max_tab_switches: number;
	viva_duration_seconds: number;
	prompt_instructions?: string;
	status?: 'pending' | 'in-progress' | 'completed';
	submission?: AssignmentSubmission | null;
	created_at?: string;
	updated_at?: string;
}

export interface AssignmentCreatePayload {
	title: string;
	description?: string;
	course?: string;
	subject?: string;
	track?: 'workforce' | 'academic';
	points?: number;
	due_date?: string;
	duration_minutes?: number;
	require_fullscreen?: boolean;
	block_clipboard?: boolean;
	require_webcam?: boolean;
	max_tab_switches?: number;
	viva_duration_seconds?: number;
	prompt_instructions?: string;
}

export const getAssignments = async (token: string): Promise<AssignmentItem[]> => {
	const res = await fetch(`${TUTOR_API_BASE_URL}/assignments/list`, {
		method: 'GET',
		headers: {
			Accept: 'application/json',
			'Content-Type': 'application/json',
			Authorization: `Bearer ${token}`
		}
	});
	if (!res.ok) {
		const err = await res.json().catch(() => ({ detail: 'Failed to load assignments' }));
		throw err.detail || 'Failed to load assignments';
	}
	return res.json();
};

export const createAssignment = async (
	token: string,
	data: AssignmentCreatePayload
): Promise<AssignmentItem> => {
	const res = await fetch(`${TUTOR_API_BASE_URL}/assignments/create`, {
		method: 'POST',
		headers: {
			Accept: 'application/json',
			'Content-Type': 'application/json',
			Authorization: `Bearer ${token}`
		},
		body: JSON.stringify(data)
	});
	if (!res.ok) {
		const err = await res.json().catch(() => ({ detail: 'Failed to create assignment' }));
		throw err.detail || 'Failed to create assignment';
	}
	return res.json();
};

export const startAssignmentExam = async (
	token: string,
	assignmentId: string
): Promise<AssignmentSubmission> => {
	const res = await fetch(`${TUTOR_API_BASE_URL}/assignments/${assignmentId}/start`, {
		method: 'POST',
		headers: {
			Accept: 'application/json',
			'Content-Type': 'application/json',
			Authorization: `Bearer ${token}`
		}
	});
	if (!res.ok) {
		const err = await res.json().catch(() => ({ detail: 'Failed to start exam session' }));
		throw err.detail || 'Failed to start exam session';
	}
	return res.json();
};

export const logExamViolationEvent = async (
	token: string,
	submissionId: string,
	payload: { event_type: string; away_ms?: number; detail?: string }
): Promise<AssignmentSubmission> => {
	const res = await fetch(`${TUTOR_API_BASE_URL}/assignments/submissions/${submissionId}/event`, {
		method: 'POST',
		headers: {
			Accept: 'application/json',
			'Content-Type': 'application/json',
			Authorization: `Bearer ${token}`
		},
		body: JSON.stringify(payload)
	});
	if (!res.ok) {
		const err = await res.json().catch(() => ({ detail: 'Failed to log exam telemetry' }));
		throw err.detail || 'Failed to log exam telemetry';
	}
	return res.json();
};

export const submitAssignmentAnswer = async (
	token: string,
	submissionId: string,
	payload: {
		answer_text: string;
		total_keystrokes: number;
		backspace_count: number;
		synthetic_input_detected: boolean;
		webcam_verified: boolean;
		time_spent_seconds: number;
	}
): Promise<AssignmentSubmission> => {
	const res = await fetch(`${TUTOR_API_BASE_URL}/assignments/submissions/${submissionId}/submit`, {
		method: 'POST',
		headers: {
			Accept: 'application/json',
			'Content-Type': 'application/json',
			Authorization: `Bearer ${token}`
		},
		body: JSON.stringify(payload)
	});
	if (!res.ok) {
		const err = await res.json().catch(() => ({ detail: 'Failed to submit exam answer' }));
		throw err.detail || 'Failed to submit exam answer';
	}
	return res.json();
};

export const submitAssignmentViva = async (
	token: string,
	submissionId: string,
	vivaAnswer: string
): Promise<AssignmentSubmission> => {
	const res = await fetch(`${TUTOR_API_BASE_URL}/assignments/submissions/${submissionId}/viva`, {
		method: 'POST',
		headers: {
			Accept: 'application/json',
			'Content-Type': 'application/json',
			Authorization: `Bearer ${token}`
		},
		body: JSON.stringify({ viva_answer: vivaAnswer })
	});
	if (!res.ok) {
		const err = await res.json().catch(() => ({ detail: 'Failed to submit Viva verification' }));
		throw err.detail || 'Failed to submit Viva verification';
	}
	return res.json();
};

export const getAllSubmissions = async (token: string): Promise<AssignmentSubmission[]> => {
	const res = await fetch(`${TUTOR_API_BASE_URL}/assignments/submissions/all`, {
		method: 'GET',
		headers: {
			Accept: 'application/json',
			'Content-Type': 'application/json',
			Authorization: `Bearer ${token}`
		}
	});
	if (!res.ok) {
		const err = await res.json().catch(() => ({ detail: 'Failed to load submissions' }));
		throw err.detail || 'Failed to load submissions';
	}
	return res.json();
};

export const gradeSubmission = async (
	token: string,
	submissionId: string,
	score: number,
	teacherFeedback?: string
): Promise<AssignmentSubmission> => {
	const res = await fetch(`${TUTOR_API_BASE_URL}/assignments/submissions/${submissionId}/grade`, {
		method: 'PATCH',
		headers: {
			Accept: 'application/json',
			'Content-Type': 'application/json',
			Authorization: `Bearer ${token}`
		},
		body: JSON.stringify({ score, teacher_feedback: teacherFeedback })
	});
	if (!res.ok) {
		const err = await res.json().catch(() => ({ detail: 'Failed to save grade' }));
		throw err.detail || 'Failed to save grade';
	}
	return res.json();
};
