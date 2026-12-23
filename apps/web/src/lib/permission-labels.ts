import type { ProjectPermission } from '@teevrakarya/shared';

/** Plain-language names for each permission, shown on the project overview. */
export const PERMISSION_LABELS: Record<ProjectPermission, string> = {
  'project.view': 'See requests, the board and progress',
  'request.submit': 'Send feedback and new requests',
  'request.createInternal': 'Create internal tasks',
  'request.approveScope': 'Approve scope',
  'request.setPriority': 'Set priority',
  'request.confirm': 'Confirm requests for the client',
  'request.move': 'Move cards on the board',
  'request.moveAssigned': 'Move your own assigned work',
  'commit.link': 'Link commits to requests',
  'commit.linkAssigned': 'Link commits to your assigned work',
  'repo.connect': 'Connect repositories and webhooks',
  'code.view': 'See commits, pull requests and files',
  'progress.viewSummary': 'See progress summaries',
  'comment.teamOnly': 'Write and read team-only comments',
  'commercial.view': 'See estimates, budget and change cost',
  'commercial.edit': 'Change estimates and budget status',
  'work.acceptOrReopen': 'Accept or reopen finished work',
  'project.update': 'Edit project details',
  'history.viewAll': 'See the full change history',
  'history.viewCodeEvents': 'See code events in the history',
  'history.viewOwnActions': 'See your own actions in the history',
  'history.viewClientActions': 'See client actions in the history',
  'members.view': 'See who is in the project',
  'members.viewContact': 'See team contact details',
};
