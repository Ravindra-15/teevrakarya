/**
 * Two separate role systems:
 * - Workspace roles describe someone's place in the agency account.
 * - Project roles describe what someone can do inside one project.
 */

export const WORKSPACE_ROLES = ['owner', 'admin', 'member'] as const;
export type WorkspaceRole = (typeof WORKSPACE_ROLES)[number];

export const PROJECT_ROLES = [
  'project_manager',
  'tech_lead',
  'developer',
  'client_owner',
  'client_member',
] as const;
export type ProjectRole = (typeof PROJECT_ROLES)[number];

export const TEAM_ROLES = [
  'project_manager',
  'tech_lead',
  'developer',
] as const satisfies readonly ProjectRole[];
export const CLIENT_ROLES = [
  'client_owner',
  'client_member',
] as const satisfies readonly ProjectRole[];

export function isTeamRole(role: ProjectRole): boolean {
  return (TEAM_ROLES as readonly ProjectRole[]).includes(role);
}

export function isClientRole(role: ProjectRole): boolean {
  return (CLIENT_ROLES as readonly ProjectRole[]).includes(role);
}

export const WORKSPACE_ROLE_LABELS: Record<WorkspaceRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  member: 'Member',
};

export const PROJECT_ROLE_LABELS: Record<ProjectRole, string> = {
  project_manager: 'Project manager',
  tech_lead: 'Tech lead',
  developer: 'Developer',
  client_owner: 'Client owner',
  client_member: 'Client member',
};

export const PROJECT_ROLE_DESCRIPTIONS: Record<ProjectRole, string> = {
  project_manager: 'Runs the project: approves scope, sets priority, sees estimates and budget.',
  tech_lead: 'Leads the build: moves work, connects repositories, invites developers.',
  developer: 'Builds assigned work and links commits. Never sees estimates or budget.',
  client_owner: 'Speaks for the client: confirms requests, accepts work, sees estimates.',
  client_member: 'Sends feedback and follows progress. Sees summaries, not code.',
};
