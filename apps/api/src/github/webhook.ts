import type { Request, RequestHandler, Response } from 'express';
import type { Logger } from 'pino';
import { AppError, badRequest, isDuplicateKeyError, notFound, unauthorized } from '../lib/errors';
import { requestMeta } from '../lib/http';
import { WebhookDelivery } from '../models/github.model';
import type { JobQueue } from '../queue/types';
import { logSecurityEvent } from '../services/audit';
import { HANDLED_EVENTS, deliverySummary } from './payloads';
import { verifyWebhookSignature } from './signature';

/**
 * POST /api/v1/webhooks/github. Checks the signature on the raw body (timing-safe), stores the
 * delivery once (GitHub's delivery id), queues the work and answers at once. Nothing is
 * processed before the signature is verified.
 */
export function createGithubWebhookHandler(deps: {
  secret: string | null;
  queue: JobQueue;
  logger: Logger;
}): RequestHandler {
  const { secret, queue, logger } = deps;

  return async (req: Request, res: Response) => {
    if (!secret) throw notFound('This route does not exist.');
    const body: unknown = req.body;
    if (!Buffer.isBuffer(body)) {
      throw new AppError(415, 'VALIDATION_ERROR', 'Send GitHub webhooks as application/json.');
    }
    const event = req.get('x-github-event') ?? '';
    const deliveryId = req.get('x-github-delivery') ?? '';
    if (!/^[a-z_]{1,50}$/.test(event) || !/^[\w-]{1,100}$/.test(deliveryId)) {
      throw badRequest('VALIDATION_ERROR', 'Missing GitHub delivery headers.');
    }
    if (!verifyWebhookSignature(secret, body, req.get('x-hub-signature-256'))) {
      logger.warn(
        { event, deliveryId, ip: req.ip },
        'Rejected a GitHub webhook with a bad signature',
      );
      await logSecurityEvent('github.webhook_signature_invalid', {
        meta: requestMeta(req),
        details: { event, deliveryId },
      });
      throw unauthorized('UNAUTHENTICATED', 'Invalid signature.');
    }
    let payload: unknown;
    try {
      payload = JSON.parse(body.toString('utf8')) as unknown;
    } catch {
      throw badRequest('VALIDATION_ERROR', 'The webhook body is not valid JSON.');
    }

    const handled = HANDLED_EVENTS.has(event);
    try {
      await WebhookDelivery.create({
        deliveryId,
        event,
        ...deliverySummary(payload),
        payload: handled && event !== 'ping' ? payload : null,
        status: handled && event !== 'ping' ? 'queued' : 'ignored',
        receivedAt: new Date(),
        processedAt: handled && event !== 'ping' ? null : new Date(),
      });
    } catch (error) {
      // The same delivery again (GitHub redelivery or a retry): already stored, nothing to do.
      if (isDuplicateKeyError(error)) {
        res.status(200).json({ ok: true, duplicate: true });
        return;
      }
      throw error;
    }
    if (handled && event !== 'ping') {
      try {
        await queue.enqueue('github.webhook', { deliveryId });
      } catch (error) {
        // Let GitHub's redelivery work instead of being treated as a duplicate.
        await WebhookDelivery.deleteOne({ deliveryId });
        throw error;
      }
    }
    res.status(202).json({ ok: true });
  };
}
