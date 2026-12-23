import { createAppAuth } from '@octokit/auth-app';
import { Octokit } from '@octokit/rest';
import { normalizePrivateKey, type GithubEnv } from '../config/github-env';

/**
 * Everything Teevrakarya asks GitHub, behind one interface. The real implementation uses a
 * GitHub App (short-lived installation tokens, read-only permissions); tests and e2e runs use
 * the in-memory fake in fake.ts. URLs to GitHub pages are built by callers, never taken from
 * payloads.
 */
export interface RepoInfo {
  id: number;
  fullName: string;
  private: boolean;
  defaultBranch: string;
}

export interface CommitInfo {
  sha: string;
  message: string;
  authorName: string | null;
  authorLogin: string | null;
  committedAt: string;
  files?: string[];
}

export interface PullInfo {
  number: number;
  title: string;
  body: string;
  state: 'open' | 'closed' | 'merged';
  draft: boolean;
  baseBranch: string;
  headBranch: string;
  authorLogin: string | null;
  mergedAt: string | null;
  closedAt: string | null;
  updatedAt: string;
}

export interface InstallationInfo {
  id: number;
  accountLogin: string;
  accountId: number;
  accountType: 'User' | 'Organization';
  suspended: boolean;
}

export interface GitHubGateway {
  /** Where a person installs the app (GitHub sends them back to our callback with a code). */
  installUrl(state: string): string;
  /** Swaps the callback's code for a user token, used once to check installations, then dropped. */
  exchangeCode(code: string): Promise<string>;
  userInstallationIds(userToken: string): Promise<number[]>;
  getInstallation(installationId: number): Promise<InstallationInfo | null>;
  listInstallationRepos(installationId: number): Promise<RepoInfo[]>;
  getRepo(installationId: number, githubRepoId: number): Promise<RepoInfo | null>;
  listCommits(
    installationId: number,
    fullName: string,
    branch: string,
    options: { limit: number; stopAtSha?: string | null },
  ): Promise<CommitInfo[]>;
  listPulls(
    installationId: number,
    fullName: string,
    options: { limit: number; updatedSince?: Date | null },
  ): Promise<PullInfo[]>;
  /** Commits reachable from `before` but not from `after`: what a force-push threw away. */
  commitsRemovedByForcePush(
    installationId: number,
    fullName: string,
    before: string,
    after: string,
  ): Promise<string[]>;
  getCommit(installationId: number, fullName: string, sha: string): Promise<CommitInfo | null>;
  getPull(installationId: number, fullName: string, number: number): Promise<PullInfo | null>;
}

/** GitHub said no to the sign-in code (expired, reused or forged). */
export class GitHubAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GitHubAuthError';
  }
}

const statusOf = (error: unknown) =>
  typeof error === 'object' && error !== null && 'status' in error ? error.status : undefined;

async function orNull<T>(work: () => Promise<T>, missing: number[] = [404]): Promise<T | null> {
  try {
    return await work();
  } catch (error) {
    const status = statusOf(error);
    if (typeof status === 'number' && missing.includes(status)) return null;
    throw error;
  }
}

function splitName(fullName: string): { owner: string; repo: string } {
  const [owner = '', repo = ''] = fullName.split('/');
  return { owner, repo };
}

interface RawRepo {
  id: number;
  full_name: string;
  private: boolean;
  default_branch?: string;
}
const toRepo = (raw: RawRepo): RepoInfo => ({
  id: raw.id,
  fullName: raw.full_name,
  private: raw.private,
  defaultBranch: raw.default_branch ?? 'main',
});

interface RawCommit {
  sha: string;
  commit: {
    message: string;
    author?: { name?: string | null; date?: string | null } | null;
    committer?: { date?: string | null } | null;
  };
  author?: { login?: string | null } | null;
  files?: { filename: string }[];
}
const toCommit = (raw: RawCommit): CommitInfo => ({
  sha: raw.sha,
  message: raw.commit.message,
  authorName: raw.commit.author?.name ?? null,
  authorLogin: raw.author?.login ?? null,
  committedAt: raw.commit.author?.date ?? raw.commit.committer?.date ?? new Date().toISOString(),
  ...(raw.files ? { files: raw.files.slice(0, 100).map((file) => file.filename) } : {}),
});

interface RawPull {
  number: number;
  title: string;
  body?: string | null;
  state: string;
  draft?: boolean;
  merged_at: string | null;
  closed_at: string | null;
  updated_at: string;
  base: { ref: string };
  head: { ref: string };
  user?: { login?: string | null } | null;
}
const toPull = (raw: RawPull): PullInfo => ({
  number: raw.number,
  title: raw.title,
  body: raw.body ?? '',
  state: raw.merged_at ? 'merged' : raw.state === 'open' ? 'open' : 'closed',
  draft: raw.draft ?? false,
  baseBranch: raw.base.ref,
  headBranch: raw.head.ref,
  authorLogin: raw.user?.login ?? null,
  mergedAt: raw.merged_at,
  closedAt: raw.closed_at,
  updatedAt: raw.updated_at,
});

type RequiredGithubEnv = Required<
  Pick<
    GithubEnv,
    | 'GITHUB_APP_ID'
    | 'GITHUB_APP_SLUG'
    | 'GITHUB_APP_PRIVATE_KEY'
    | 'GITHUB_APP_CLIENT_ID'
    | 'GITHUB_APP_CLIENT_SECRET'
  >
> &
  Pick<GithubEnv, 'GITHUB_API_URL' | 'GITHUB_WEB_URL'>;

/** The real gateway: a GitHub App with read-only Contents, Metadata and Pull requests access. */
export function createGitHubGateway(
  env: RequiredGithubEnv,
  options: { fetch?: typeof fetch } = {},
): GitHubGateway {
  const fetchImpl = options.fetch ?? fetch;
  const baseUrl = env.GITHUB_API_URL.replace(/\/$/, '');
  const webUrl = env.GITHUB_WEB_URL.replace(/\/$/, '');
  const request = options.fetch ? { fetch: options.fetch } : undefined;
  const auth = {
    appId: env.GITHUB_APP_ID,
    privateKey: normalizePrivateKey(env.GITHUB_APP_PRIVATE_KEY),
  };
  const app = new Octokit({ authStrategy: createAppAuth, auth, baseUrl, request });
  // One client per installation, so its short-lived token is cached and reused (never stored).
  const clients = new Map<number, Octokit>();
  const forInstallation = (installationId: number): Octokit => {
    let client = clients.get(installationId);
    if (!client) {
      if (clients.size >= 500) clients.clear();
      client = new Octokit({
        authStrategy: createAppAuth,
        auth: { ...auth, installationId },
        baseUrl,
        request,
      });
      clients.set(installationId, client);
    }
    return client;
  };

  return {
    installUrl: (state) =>
      `${webUrl}/apps/${env.GITHUB_APP_SLUG}/installations/new?state=${encodeURIComponent(state)}`,

    async exchangeCode(code) {
      const response = await fetchImpl(`${webUrl}/login/oauth/access_token`, {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: JSON.stringify({
          client_id: env.GITHUB_APP_CLIENT_ID,
          client_secret: env.GITHUB_APP_CLIENT_SECRET,
          code,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      const data = (await response.json().catch(() => null)) as {
        access_token?: unknown;
        error?: unknown;
      } | null;
      if (!response.ok || typeof data?.access_token !== 'string') {
        throw new GitHubAuthError(
          typeof data?.error === 'string' ? data.error : `GitHub answered ${response.status}`,
        );
      }
      return data.access_token;
    },

    async userInstallationIds(userToken) {
      const user = new Octokit({ auth: userToken, baseUrl, request });
      const installations = await user.paginate(
        user.rest.apps.listInstallationsForAuthenticatedUser,
        { per_page: 100 },
      );
      return installations.map((installation) => installation.id);
    },

    async getInstallation(installationId) {
      const data = await orNull(
        async () => (await app.rest.apps.getInstallation({ installation_id: installationId })).data,
      );
      if (!data?.account) return null;
      const account = data.account as { login?: string; slug?: string; id: number; type?: string };
      return {
        id: data.id,
        accountLogin: account.login ?? account.slug ?? String(account.id),
        accountId: account.id,
        accountType: account.type === 'Organization' ? 'Organization' : 'User',
        suspended: Boolean(data.suspended_at),
      };
    },

    async listInstallationRepos(installationId) {
      const client = forInstallation(installationId);
      const repos = await client.paginate(client.rest.apps.listReposAccessibleToInstallation, {
        per_page: 100,
      });
      return repos.slice(0, 500).map(toRepo);
    },

    async getRepo(installationId, githubRepoId) {
      const client = forInstallation(installationId);
      const data = await orNull(
        async () =>
          (
            await client.request('GET /repositories/{repository_id}', {
              repository_id: githubRepoId,
            })
          ).data as RawRepo,
        [403, 404],
      );
      return data ? toRepo(data) : null;
    },

    async listCommits(installationId, fullName, branch, { limit, stopAtSha }) {
      const client = forInstallation(installationId);
      const result: CommitInfo[] = [];
      const pages = client.paginate.iterator(client.rest.repos.listCommits, {
        ...splitName(fullName),
        sha: branch,
        per_page: Math.min(limit, 100),
      });
      try {
        for await (const page of pages) {
          for (const item of page.data) {
            if (stopAtSha && item.sha === stopAtSha) return result;
            result.push(toCommit(item));
            if (result.length >= limit) return result;
          }
        }
      } catch (error) {
        // 404: no such branch; 409: the repository is empty.
        const status = statusOf(error);
        if (status === 404 || status === 409) return result;
        throw error;
      }
      return result;
    },

    async listPulls(installationId, fullName, { limit, updatedSince }) {
      const client = forInstallation(installationId);
      const result: PullInfo[] = [];
      const pages = client.paginate.iterator(client.rest.pulls.list, {
        ...splitName(fullName),
        state: 'all',
        sort: 'updated',
        direction: 'desc',
        per_page: Math.min(limit, 100),
      });
      for await (const page of pages) {
        for (const item of page.data) {
          if (updatedSince && new Date(item.updated_at) < updatedSince) return result;
          result.push(toPull(item));
          if (result.length >= limit) return result;
        }
      }
      return result;
    },

    async commitsRemovedByForcePush(installationId, fullName, before, after) {
      const client = forInstallation(installationId);
      const data = await orNull(
        async () =>
          (
            await client.rest.repos.compareCommitsWithBasehead({
              ...splitName(fullName),
              basehead: `${after}...${before}`,
            })
          ).data,
      );
      return data ? data.commits.map((commit) => commit.sha) : [];
    },

    async getCommit(installationId, fullName, sha) {
      const client = forInstallation(installationId);
      const data = await orNull(
        async () => (await client.rest.repos.getCommit({ ...splitName(fullName), ref: sha })).data,
        [404, 422],
      );
      return data ? toCommit(data) : null;
    },

    async getPull(installationId, fullName, number) {
      const client = forInstallation(installationId);
      const data = await orNull(
        async () =>
          (await client.rest.pulls.get({ ...splitName(fullName), pull_number: number })).data,
      );
      return data ? toPull(data) : null;
    },
  };
}
