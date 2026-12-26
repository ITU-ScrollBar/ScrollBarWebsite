import { createHash, timingSafeEqual } from 'node:crypto';
import express from 'express';
import * as admin from 'firebase-admin';
import { buildComment, validateCommentBody } from './forms/comments';
import { resolveEnv } from './httpAuth';
import { AGENT_AUTHOR, TicketDepartment } from './types/types-file';

// For the agent dashboard (AnsiDK/agent-platform), which turns IT tickets into pull requests. It has one
// shared secret instead of a user, and can only read the text of an IT ticket and comment on it.

const db = admin.firestore();
const router = express.Router();

const hash = (value: string) => createHash('sha256').update(value).digest();

router.use((req, res, next) => {
  const secret = process.env.AGENT_TICKET_SECRET?.trim() ?? '';
  // A missing or short secret closes these routes instead of opening them.
  if (secret.length < 32 || !timingSafeEqual(hash(req.headers.authorization ?? ''), hash(`Bearer ${secret}`))) {
    return res.status(401).send('Missing or wrong secret');
  }
  return next();
});

// Tickets in other departments look like they don't exist.
const isOpenToAgent = (ticket: admin.firestore.DocumentSnapshot) =>
  ticket.exists &&
  ticket.get('deleted') !== true &&
  (ticket.get('department') ?? TicketDepartment.IT) === TicketDepartment.IT;

const ticketRef = (id: string) => db.collection('env').doc(resolveEnv()).collection('tickets').doc(id);

// Leaves out who submitted the ticket, its images and its comments.
router.get('/tickets/:id', async (req, res) => {
  try {
    const ticket = await ticketRef(req.params.id).get();
    if (!isOpenToAgent(ticket)) {
      return res.status(404).send('Ticket not found');
    }

    return res.status(200).json({
      title: ticket.get('title') ?? '',
      description: ticket.get('description') ?? '',
    });
  } catch (error) {
    console.error('Agent ticket error', error);
    return res.status(500).send('Unable to read ticket');
  }
});

// PUT with an id chosen by the dashboard, so sending a comment again after a lost answer adds it once.
router.put('/tickets/:id/comments/:commentId', async (req, res) => {
  try {
    const { body, error } = validateCommentBody(((req.body ?? {}) as { body?: unknown }).body);
    if (!body) {
      return res.status(400).send(error);
    }

    const ref = ticketRef(req.params.id);
    const id = `${AGENT_AUTHOR}-${req.params.commentId}`;
    const found = await db.runTransaction(async (transaction) => {
      const ticket = await transaction.get(ref);
      if (!isOpenToAgent(ticket)) {
        return false;
      }

      const comments = (ticket.get('comments') ?? []) as { id?: string }[];
      if (!comments.some((comment) => comment?.id === id)) {
        transaction.update(ref, {
          comments: [...comments, { ...buildComment(body, AGENT_AUTHOR), id }],
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        });
      }
      return true;
    });

    return found ? res.status(200).json({ ok: true }) : res.status(404).send('Ticket not found');
  } catch (error) {
    console.error('Agent comment error', error);
    return res.status(500).send('Unable to add comment');
  }
});

export default router;
