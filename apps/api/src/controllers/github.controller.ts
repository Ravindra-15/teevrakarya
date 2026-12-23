import {
  commitsQuerySchema,
  connectRepositorySchema,
  githubCallbackSchema,
  manualCodeLinkSchema,
  memberReposSchema,
  repoNeedSchema,
  updateRepositorySchema,
} from '@teevrakarya/shared';
import type { Request, Response } from 'express';
import { getAuth, param, requestMeta } from '../lib/http';
import { getProjectContext } from '../middleware/project-access';
import type { Services } from '../services';

/** GitHub connection, repositories and code on requests. */
export function createGithubController({ services }: { services: Services }) {
  const { github, code } = services;
  const repositoryId = (req: Request) => param(req, 'repositoryId');

  return {
    setup: async (req: Request, res: Response) => {
      res.json(await github.setup(getProjectContext(req)));
    },

    startInstall: async (req: Request, res: Response) => {
      res.json(await github.startInstall(getProjectContext(req), getAuth(req).user));
    },

    completeInstall: async (req: Request, res: Response) => {
      const input = githubCallbackSchema.parse(req.body);
      res.json(await github.completeInstall(getAuth(req).user, input, requestMeta(req)));
    },

    availableRepos: async (req: Request, res: Response) => {
      res.json({ repositories: await github.availableRepos(getProjectContext(req)) });
    },

    listRepos: async (req: Request, res: Response) => {
      res.json({ repositories: await github.list(getProjectContext(req)) });
    },

    connectRepo: async (req: Request, res: Response) => {
      const input = connectRepositorySchema.parse(req.body);
      const repository = await github.connect(
        getProjectContext(req),
        getAuth(req).user,
        input,
        requestMeta(req),
      );
      res.status(201).json({ repository });
    },

    updateRepo: async (req: Request, res: Response) => {
      const input = updateRepositorySchema.parse(req.body);
      res.json({
        repository: await github.update(
          getProjectContext(req),
          getAuth(req).user,
          repositoryId(req),
          input,
          requestMeta(req),
        ),
      });
    },

    syncRepo: async (req: Request, res: Response) => {
      await github.sync(getProjectContext(req), repositoryId(req));
      res.status(202).json({ queued: true });
    },

    disconnectRepo: async (req: Request, res: Response) => {
      res.json({
        repository: await github.disconnect(
          getProjectContext(req),
          getAuth(req).user,
          repositoryId(req),
          requestMeta(req),
        ),
      });
    },

    setMemberRepos: async (req: Request, res: Response) => {
      const input = memberReposSchema.parse(req.body);
      res.json(
        await github.setMemberRepos(
          getProjectContext(req),
          getAuth(req).user,
          param(req, 'userId'),
          input,
          requestMeta(req),
        ),
      );
    },

    recentCommits: async (req: Request, res: Response) => {
      const query = commitsQuerySchema.parse(req.query);
      res.json({ commits: await code.recentCommits(getProjectContext(req), query.limit) });
    },

    requestCode: async (req: Request, res: Response) => {
      res.json(
        await code.requestCode(getProjectContext(req), getAuth(req).user, param(req, 'key')),
      );
    },

    linkCode: async (req: Request, res: Response) => {
      const input = manualCodeLinkSchema.parse(req.body);
      res
        .status(201)
        .json(
          await code.link(
            getProjectContext(req),
            getAuth(req).user,
            param(req, 'key'),
            input,
            requestMeta(req),
          ),
        );
    },

    unlinkCode: async (req: Request, res: Response) => {
      res.json(
        await code.unlink(
          getProjectContext(req),
          getAuth(req).user,
          param(req, 'key'),
          param(req, 'linkId'),
          requestMeta(req),
        ),
      );
    },

    setRepoNeed: async (req: Request, res: Response) => {
      const input = repoNeedSchema.parse(req.body);
      res.json(
        await code.setRepoNeed(
          getProjectContext(req),
          getAuth(req).user,
          param(req, 'key'),
          repositoryId(req),
          input,
          requestMeta(req),
        ),
      );
    },
  };
}
