import {
  AI_PROVIDER_LABELS,
  type FeedbackDto,
  type FeedbackStatus,
  type FeedbackSummaryDto,
} from '@teevrakarya/shared';

export const FEEDBACK_PERMISSIONS = ['feedback.submit', 'feedback.viewAll', 'feedback.viewClient'];

export function statusText(feedback: Pick<FeedbackSummaryDto, 'status' | 'draftCounts'>): {
  label: string;
  tone: 'working' | 'todo' | 'done' | 'problem';
} {
  const labels: Record<FeedbackStatus, { label: string; tone: 'working' | 'problem' } | null> = {
    queued: { label: 'Reading…', tone: 'working' },
    processing: { label: 'Reading…', tone: 'working' },
    failed: { label: 'Could not be read', tone: 'problem' },
    cancelled: { label: 'Not processed', tone: 'problem' },
    ready: null,
  };
  const fixed = labels[feedback.status];
  if (fixed) return fixed;
  const pending = feedback.draftCounts.pending;
  return pending > 0
    ? { label: `${pending} ${pending === 1 ? 'draft' : 'drafts'} to check`, tone: 'todo' }
    : { label: 'All handled', tone: 'done' };
}

/** One sentence on how the drafts were made, so nobody mistakes plain splitting for AI. */
export function sourceText(feedback: FeedbackDto): string {
  if (feedback.source === 'ai') {
    const provider = feedback.aiProvider ? AI_PROVIDER_LABELS[feedback.aiProvider] : 'AI';
    return `Drafts written by AI (${provider}). Check each one before you create it.`;
  }
  switch (feedback.fallbackReason) {
    case 'ai_disabled':
      return 'AI is not turned on, so each point in the notes became a draft. Check and edit them before creating.';
    case 'ai_unavailable':
      return 'The AI service was busy, so each point in the notes became a draft. Check and edit them before creating.';
    case 'ai_invalid_output':
      return 'The AI’s answer could not be used, so each point in the notes became a draft. Check and edit them before creating.';
    default:
      return feedback.drafts.length
        ? 'Each screenshot became a draft. Describe what needs to change, then create it.'
        : 'Nothing here could be turned into a draft. You can add a request by hand on the board.';
  }
}
