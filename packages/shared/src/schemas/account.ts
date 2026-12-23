import { z } from 'zod';
import { BUDGET_STATUSES } from '../permissions';
import { PASSWORD_MAX_LENGTH } from '../password';
import { PROJECT_ROLES } from '../roles';
import {
  emailSchema,
  indianMobileSchema,
  nameSchema,
  objectIdSchema,
  optionalPhoneSchema,
  passwordSchema,
  timezoneSchema,
  workspaceNameSchema,
} from './common';

// ---------- Profile ----------

/** The API accepts any of these; the service checks the phone against the account type. */
export const updateProfileSchema = z
  .object({
    name: nameSchema.optional(),
    phone: z.string().trim().max(24).optional(),
    timezone: timezoneSchema.optional(),
    emailNotifications: z.boolean().optional(),
  })
  .refine((data) => Object.values(data).some((value) => value !== undefined), {
    error: 'Nothing to update',
  });
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;

export const markNotificationsReadSchema = z
  .object({
    ids: z
      .array(z.string().regex(/^[a-f\d]{24}$/i))
      .max(100)
      .optional(),
    all: z.boolean().optional(),
  })
  .refine((data) => data.all === true || (data.ids?.length ?? 0) > 0, {
    error: 'Choose notifications to mark as read',
  });
export type MarkNotificationsReadInput = z.infer<typeof markNotificationsReadSchema>;

/** Form rules: agency accounts keep an Indian mobile; invited accounts may use any or none. */
export const agencyProfileFormSchema = z.object({
  name: nameSchema,
  phone: indianMobileSchema,
  timezone: timezoneSchema,
});
export const invitedProfileFormSchema = z.object({
  name: nameSchema,
  phone: optionalPhoneSchema,
  timezone: timezoneSchema,
});

export const changePasswordSchema = z
  .object({
    currentPassword: z
      .string()
      .min(1, { error: 'Enter your current password' })
      .max(PASSWORD_MAX_LENGTH),
    newPassword: passwordSchema,
  })
  .refine((data) => data.currentPassword !== data.newPassword, {
    error: 'Choose a password different from your current one',
    path: ['newPassword'],
  });
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

export const deleteAccountSchema = z.object({
  confirmEmail: emailSchema,
  password: z.string().max(PASSWORD_MAX_LENGTH).optional(),
});
export type DeleteAccountInput = z.infer<typeof deleteAccountSchema>;

// ---------- Workspaces ----------

/** Creating a workspace makes you an agency, so an Indian mobile is needed if you have none yet. */
export const createWorkspaceSchema = z.object({
  name: workspaceNameSchema,
  phone: z.string().trim().max(24).optional(),
});
export type CreateWorkspaceInput = z.infer<typeof createWorkspaceSchema>;

export const updateWorkspaceSchema = z.object({ name: workspaceNameSchema });
export type UpdateWorkspaceInput = z.infer<typeof updateWorkspaceSchema>;

export const updateWorkspaceMemberSchema = z.object({
  role: z.enum(['admin', 'member'], { error: 'Choose admin or member' }),
});
export type UpdateWorkspaceMemberInput = z.infer<typeof updateWorkspaceMemberSchema>;

export const transferOwnershipSchema = z.object({ userId: objectIdSchema });
export type TransferOwnershipInput = z.infer<typeof transferOwnershipSchema>;

// ---------- Projects ----------

export const projectNameSchema = z
  .string({ error: 'Enter a project name' })
  .trim()
  .min(2, { error: 'Enter at least 2 characters' })
  .max(80, { error: 'Use 80 characters or fewer' });

export const projectDescriptionSchema = z
  .string()
  .trim()
  .max(500, { error: 'Use 500 characters or fewer' });

export const createProjectSchema = z.object({
  name: projectNameSchema,
  description: projectDescriptionSchema.optional(),
});
export type CreateProjectInput = z.infer<typeof createProjectSchema>;

export const updateProjectSchema = z
  .object({
    name: projectNameSchema.optional(),
    description: projectDescriptionSchema.optional(),
    budgetStatus: z.enum(BUDGET_STATUSES).nullable().optional(),
  })
  .refine((data) => Object.values(data).some((value) => value !== undefined), {
    error: 'Nothing to update',
  });
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;

export const updateProjectMemberSchema = z.object({
  role: z.enum(PROJECT_ROLES, { error: 'Choose a role' }),
});
export type UpdateProjectMemberInput = z.infer<typeof updateProjectMemberSchema>;

// ---------- Invites ----------

export const createInviteSchema = z.object({
  email: emailSchema,
  role: z.enum(PROJECT_ROLES, { error: 'Choose a role' }),
});
export type CreateInviteInput = z.infer<typeof createInviteSchema>;
