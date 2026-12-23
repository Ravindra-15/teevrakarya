import {
  REPORT_TITLES,
  can,
  type AskQuestionInput,
  type AssistantAnswerDto,
  type ReportRequestInput,
} from '@teevrakarya/shared';
import { isObjectIdOrHexString } from 'mongoose';
import type { Logger } from 'pino';
import type { Env } from '../config/env';
import { AppError, forbidden, notFound } from '../lib/errors';
import { AiAnswer, type AiAnswerDoc } from '../models/assistant.model';
import type { UserDoc } from '../models/user.model';
import type { JobQueue } from '../queue/types';
import type { ProjectAccess } from './access';

const ONE_HOUR = 60 * 60 * 1000;

export function toAnswerDto(answer: AiAnswerDoc): AssistantAnswerDto {
  return {
    id: answer.id,
    kind: answer.kind,
    question: answer.question,
    status: answer.status,
    answer: answer.status === 'failed' ? answer.error : answer.answer,
    sources: answer.sources.map((source) => ({ key: source.key, title: source.title })),
    source: answer.source,
    provider: answer.provider,
    createdAt: answer.createdAt.toISOString(),
    readyAt: answer.readyAt?.toISOString() ?? null,
  };
}

/**
 * The assistant's API side: questions and reports are queued (AI runs only in background jobs)
 * and each person sees only their own answers. What goes into an answer is decided by the job,
 * from what the person may see when it runs.
 */
export function createAssistantService(deps: { env: Env; queue: JobQueue; logger: Logger }) {
  const { env, queue, logger } = deps;

  async function checkBudget(access: ProjectAccess) {
    const recent = await AiAnswer.countDocuments({
      projectId: access.project._id,
      createdAt: { $gte: new Date(Date.now() - ONE_HOUR) },
    });
    if (recent >= env.AI_ASK_PER_HOUR) {
      throw new AppError(
        429,
        'RATE_LIMITED',
        'This project has asked the assistant a lot in the last hour. Please try again a little later.',
        { retryAfterSeconds: 600 },
      );
    }
  }

  async function queueAnswer(answer: AiAnswerDoc): Promise<AssistantAnswerDto> {
    try {
      await queue.enqueue('ai.answer', { answerId: answer.id });
    } catch (error) {
      logger.error({ err: error }, 'Could not queue an assistant answer');
      answer.set({
        status: 'failed',
        error: 'The assistant is not available right now.',
        readyAt: new Date(),
      });
      await answer.save();
    }
    return toAnswerDto(answer);
  }

  return {
    async ask(
      access: ProjectAccess,
      user: UserDoc,
      input: AskQuestionInput,
    ): Promise<AssistantAnswerDto> {
      if (!can(access.role, 'assistant.ask'))
        throw forbidden('Your role cannot ask the assistant.');
      await checkBudget(access);
      const answer = await AiAnswer.create({
        projectId: access.project._id,
        workspaceId: access.project.workspaceId,
        userId: user._id,
        role: access.role,
        kind: 'question',
        question: input.question,
      });
      return queueAnswer(answer);
    },

    async report(
      access: ProjectAccess,
      user: UserDoc,
      input: ReportRequestInput,
    ): Promise<AssistantAnswerDto> {
      if (!can(access.role, 'report.daily')) throw forbidden('Your role cannot create reports.');
      await checkBudget(access);
      const answer = await AiAnswer.create({
        projectId: access.project._id,
        workspaceId: access.project.workspaceId,
        userId: user._id,
        role: access.role,
        kind: input.kind,
        question: REPORT_TITLES[input.kind],
      });
      return queueAnswer(answer);
    },

    /** Only ever this person's own answers in this project. */
    async list(access: ProjectAccess, user: UserDoc): Promise<AssistantAnswerDto[]> {
      const answers = await AiAnswer.find({ projectId: access.project._id, userId: user._id })
        .sort({ createdAt: -1 })
        .limit(30);
      return answers.map(toAnswerDto);
    },

    async get(access: ProjectAccess, user: UserDoc, answerId: string): Promise<AssistantAnswerDto> {
      if (!isObjectIdOrHexString(answerId)) throw notFound('Answer not found.');
      const answer = await AiAnswer.findOne({
        _id: answerId,
        projectId: access.project._id,
        userId: user._id,
      });
      if (!answer) throw notFound('Answer not found.');
      return toAnswerDto(answer);
    },

    async clear(access: ProjectAccess, user: UserDoc): Promise<{ deleted: number }> {
      const result = await AiAnswer.deleteMany({ projectId: access.project._id, userId: user._id });
      return { deleted: result.deletedCount };
    },
  };
}

export type AssistantService = ReturnType<typeof createAssistantService>;
