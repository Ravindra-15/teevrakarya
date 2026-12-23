import { z } from 'zod';
import { BRANCH_PATTERN, CODE_LINK_KINDS } from '../code';
import { objectIdSchema } from './common';

const labelSchema = z
  .string()
  .trim()
  .min(1, { error: 'Give it a short name' })
  .max(40, { error: 'Keep it under 40 characters' });

const techTagsSchema = z
  .array(z.string().trim().min(1).max(24, { error: 'Keep each tag under 24 characters' }))
  .max(6, { error: 'Up to 6 tags' });

const branchSchema = z
  .string()
  .trim()
  .regex(BRANCH_PATTERN, { error: 'Use a valid branch name, for example main' });

const githubId = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER);

/** Connect one repository from a linked GitHub installation to a project. */
export const connectRepositorySchema = z.object({
  installationId: githubId,
  githubRepoId: githubId,
  label: labelSchema.optional(),
  techTags: techTagsSchema.optional(),
  doneBranch: branchSchema.optional(),
});
export type ConnectRepositoryInput = z.infer<typeof connectRepositorySchema>;

export const updateRepositorySchema = z
  .object({
    label: labelSchema.optional(),
    techTags: techTagsSchema.optional(),
    doneBranch: branchSchema.optional(),
  })
  .refine((data) => Object.values(data).some((value) => value !== undefined), {
    error: 'Nothing to update',
  });
export type UpdateRepositoryInput = z.infer<typeof updateRepositorySchema>;

/** What GitHub sends back to our callback page after the app is installed. */
export const githubCallbackSchema = z.object({
  code: z.string().min(1).max(200),
  installationId: githubId,
  state: z.string().min(20).max(200),
});
export type GithubCallbackInput = z.infer<typeof githubCallbackSchema>;

/** Link a commit (by SHA) or a pull request (by number) to a request by hand. */
export const manualCodeLinkSchema = z
  .object({
    repositoryId: objectIdSchema,
    kind: z.enum(CODE_LINK_KINDS),
    ref: z.string().trim().min(1).max(40),
  })
  .superRefine((data, ctx) => {
    const valid =
      data.kind === 'commit' ? /^[0-9a-f]{7,40}$/i.test(data.ref) : /^#?\d{1,7}$/.test(data.ref);
    if (!valid) {
      ctx.addIssue({
        code: 'custom',
        path: ['ref'],
        message:
          data.kind === 'commit'
            ? 'Paste a commit SHA (at least 7 characters)'
            : 'Type a pull request number, for example 42',
      });
    }
  });
export type ManualCodeLinkInput = z.infer<typeof manualCodeLinkSchema>;

/** A lead says whether a request needs a repository. */
export const repoNeedSchema = z.object({ needed: z.boolean() });
export type RepoNeedInput = z.infer<typeof repoNeedSchema>;

/** Limit a developer to some repositories (empty = all of the project's). */
export const memberReposSchema = z.object({
  repoIds: z.array(objectIdSchema).max(50),
});
export type MemberReposInput = z.infer<typeof memberReposSchema>;

export const commitsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
