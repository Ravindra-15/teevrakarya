import {
  GitHubAuthError,
  type CommitInfo,
  type GitHubGateway,
  type InstallationInfo,
  type PullInfo,
  type RepoInfo,
} from './gateway';

/**
 * An in-memory GitHub for tests and e2e runs. Its install link sends the browser straight to
 * our callback page with a code, as GitHub does after a real installation.
 */
export interface FakeGitHub {
  gateway: GitHubGateway;
  addInstallation(installation: InstallationInfo, repos?: RepoInfo[]): void;
  addRepo(installationId: number, repo: RepoInfo): void;
  /** Newest first, like GitHub's commit list. */
  addCommit(fullName: string, branch: string, commit: CommitInfo): void;
  setPull(fullName: string, pull: PullInfo): void;
  setForcePushRemoved(fullName: string, shas: string[]): void;
  /** Installations the signed-in GitHub user may manage (default: all). */
  setUserInstallations(ids: number[]): void;
  calls: string[];
}

export const FAKE_GITHUB_CODE = 'fake-github-code';
const FAKE_USER_TOKEN = 'fake-user-token';

export function createFakeGitHub(options: { webUrl: string }): FakeGitHub {
  const installations = new Map<number, InstallationInfo>();
  const repos = new Map<number, RepoInfo[]>();
  const commits = new Map<string, CommitInfo[]>();
  const pulls = new Map<string, PullInfo[]>();
  const removed = new Map<string, string[]>();
  let userInstallations: number[] | null = null;
  const calls: string[] = [];
  const allCommits = (fullName: string) =>
    [...commits.entries()]
      .filter(([key]) => key.startsWith(`${fullName}@`))
      .flatMap(([, list]) => list);

  const gateway: GitHubGateway = {
    installUrl(state) {
      const [first] = installations.keys();
      const params = new URLSearchParams({
        code: FAKE_GITHUB_CODE,
        installation_id: String(first ?? 1),
        setup_action: 'install',
        state,
      });
      return `${options.webUrl.replace(/\/$/, '')}/app/github/callback?${params.toString()}`;
    },
    exchangeCode(code) {
      calls.push('exchangeCode');
      return code === FAKE_GITHUB_CODE
        ? Promise.resolve(FAKE_USER_TOKEN)
        : Promise.reject(new GitHubAuthError('bad_verification_code'));
    },
    userInstallationIds(token) {
      if (token !== FAKE_USER_TOKEN) return Promise.reject(new GitHubAuthError('bad token'));
      return Promise.resolve(userInstallations ?? [...installations.keys()]);
    },
    getInstallation: (id) => Promise.resolve(installations.get(id) ?? null),
    listInstallationRepos: (id) => Promise.resolve([...(repos.get(id) ?? [])]),
    getRepo: (installationId, repoId) =>
      Promise.resolve((repos.get(installationId) ?? []).find((repo) => repo.id === repoId) ?? null),
    listCommits(_installationId, fullName, branch, { limit, stopAtSha }) {
      calls.push(`listCommits ${fullName}@${branch}`);
      const result: CommitInfo[] = [];
      for (const commit of commits.get(`${fullName}@${branch}`) ?? []) {
        if (stopAtSha && commit.sha === stopAtSha) break;
        result.push(commit);
        if (result.length >= limit) break;
      }
      return Promise.resolve(result);
    },
    listPulls(_installationId, fullName, { limit, updatedSince }) {
      calls.push(`listPulls ${fullName}`);
      const sorted = [...(pulls.get(fullName) ?? [])].sort((a, b) =>
        b.updatedAt.localeCompare(a.updatedAt),
      );
      return Promise.resolve(
        sorted
          .filter((pull) => !updatedSince || new Date(pull.updatedAt) >= updatedSince)
          .slice(0, limit),
      );
    },
    commitsRemovedByForcePush: (_installationId, fullName) =>
      Promise.resolve(removed.get(fullName) ?? []),
    getCommit: (_installationId, fullName, sha) =>
      Promise.resolve(allCommits(fullName).find((commit) => commit.sha.startsWith(sha)) ?? null),
    getPull: (_installationId, fullName, number) =>
      Promise.resolve((pulls.get(fullName) ?? []).find((pull) => pull.number === number) ?? null),
  };

  return {
    gateway,
    calls,
    addInstallation(installation, list = []) {
      installations.set(installation.id, installation);
      repos.set(installation.id, [...list]);
    },
    addRepo(installationId, repo) {
      repos.set(installationId, [...(repos.get(installationId) ?? []), repo]);
    },
    addCommit(fullName, branch, commit) {
      const key = `${fullName}@${branch}`;
      commits.set(key, [commit, ...(commits.get(key) ?? [])]);
    },
    setPull(fullName, pull) {
      const list = (pulls.get(fullName) ?? []).filter((item) => item.number !== pull.number);
      pulls.set(fullName, [...list, pull]);
    },
    setForcePushRemoved(fullName, shas) {
      removed.set(fullName, shas);
    },
    setUserInstallations(ids) {
      userInstallations = ids;
    },
  };
}
