import express from 'express';
import * as admin from 'firebase-admin';
import { authenticateBoardMemberRequest, resolveEnv, verifyBearerToken } from '../httpAuth';
import {
  CUSTOM_FORM_LIMITS as LIMITS,
  CustomFormAnswers,
  CustomFormContent,
  CustomFormQuestion,
  Role,
  Tender,
} from '../types/types-file';
import { isThrottled } from './drinkRoutes';

const db = admin.firestore();
const dayMs = 24 * 60 * 60 * 1000;

const formsCollection = () => db.collection('env').doc(resolveEnv()).collection('customForms');
const templatesCollection = () =>
  db.collection('env').doc(resolveEnv()).collection('customFormTemplates');

type StoredForm = CustomFormContent & {
  publishAt: admin.firestore.Timestamp;
  deadline: admin.firestore.Timestamp;
  reminderAt?: admin.firestore.Timestamp | null;
  reminderSentAt?: admin.firestore.Timestamp | null;
  deleted?: boolean;
};

const questionTypes = ['short_text', 'long_text', 'single_choice', 'multiple_choice'];
const isChoice = (question: CustomFormQuestion) =>
  question.type === 'single_choice' || question.type === 'multiple_choice';
const str = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

// Checks the builder's payload; shared by forms and templates. Returns an error message or the content.
export const parseContent = (body: Record<string, unknown>): CustomFormContent | string => {
  const title = str(body.title);
  const description = str(body.description);
  if (!title || title.length > LIMITS.titleMax) return `title must be 1-${LIMITS.titleMax} characters`;
  if (description.length > LIMITS.descriptionMax) return `description is over ${LIMITS.descriptionMax} characters`;
  if (body.visibility !== 'internal' && body.visibility !== 'external') return 'visibility must be internal or external';
  if (body.reminderDaysBefore !== 0 && body.reminderDaysBefore !== 1 && body.reminderDaysBefore !== 2) {
    return 'reminderDaysBefore must be 0, 1 or 2';
  }
  if (!Array.isArray(body.questions) || !body.questions.length || body.questions.length > LIMITS.questionsMax) {
    return `a form needs 1-${LIMITS.questionsMax} questions`;
  }

  const questions: CustomFormQuestion[] = [];
  for (const raw of body.questions as Record<string, unknown>[]) {
    const id = str(raw?.id);
    const label = str(raw?.label);
    if (!/^[\w-]{1,64}$/.test(id) || questions.some((q) => q.id === id)) return 'each question needs a unique id';
    if (!label || label.length > LIMITS.labelMax) return `each question needs a text of 1-${LIMITS.labelMax} characters`;
    if (!questionTypes.includes(raw.type as string)) return `"${label}" has an unknown type`;
    const question: CustomFormQuestion = {
      id,
      label,
      type: raw.type as CustomFormQuestion['type'],
      required: raw.required === true,
    };
    if (isChoice(question)) {
      const options = Array.isArray(raw.options) ? [...new Set(raw.options.map(str).filter(Boolean))] : [];
      if (!options.length || options.length > LIMITS.optionsMax || options.some((o) => o.length > LIMITS.optionMax)) {
        return `"${label}" needs 1-${LIMITS.optionsMax} options of at most ${LIMITS.optionMax} characters`;
      }
      question.options = options;
    }
    questions.push(question);
  }

  return {
    title,
    description,
    visibility: body.visibility,
    questions,
    reminderDaysBefore: body.reminderDaysBefore,
  };
};

export const parseAnswers = (questions: CustomFormQuestion[], raw: unknown): CustomFormAnswers | string => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'answers must be an object';
  const input = raw as Record<string, unknown>;
  const answers: CustomFormAnswers = {};

  for (const question of questions) {
    const value = input[question.id];
    if (question.type === 'multiple_choice') {
      const picked = Array.isArray(value) ? [...new Set(value)] : [];
      if (!picked.every((v) => typeof v === 'string' && question.options?.includes(v))) {
        return `"${question.label}" has an option that doesn't exist`;
      }
      if (question.required && !picked.length) return `"${question.label}" is required`;
      if (picked.length) answers[question.id] = picked as string[];
      continue;
    }
    const text = str(value);
    if (question.required && !text) return `"${question.label}" is required`;
    if (text.length > LIMITS.answerMax) return `"${question.label}" is over ${LIMITS.answerMax} characters`;
    if (question.type === 'single_choice' && text && !question.options?.includes(text)) {
      return `"${question.label}" has an option that doesn't exist`;
    }
    if (text) answers[question.id] = text;
  }

  return answers;
};

const parseDate = (value: unknown): Date | null => {
  const parsed = new Date(typeof value === 'string' ? value : NaN);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

// Builds the stored form fields from a create/update payload, or returns an error message.
const parseForm = (body: Record<string, unknown>) => {
  const content = parseContent(body);
  if (typeof content === 'string') return content;
  const publishAt = parseDate(body.publishAt);
  const deadline = parseDate(body.deadline);
  if (!publishAt || !deadline) return 'publishAt and deadline must be valid dates';
  if (deadline <= publishAt) return 'the deadline must be after the publish date';

  // Only internal forms know who hasn't answered, so external forms never get a reminder.
  const reminderDays = content.visibility === 'internal' ? content.reminderDaysBefore : 0;
  const reminderAt = reminderDays ? new Date(deadline.getTime() - reminderDays * dayMs) : null;
  if (reminderAt && reminderAt <= publishAt) {
    return 'the reminder would go out before the form is published; move the deadline or pick fewer days';
  }

  return {
    ...content,
    reminderDaysBefore: reminderDays,
    publishAt: admin.firestore.Timestamp.fromDate(publishAt),
    deadline: admin.firestore.Timestamp.fromDate(deadline),
    reminderAt: reminderAt ? admin.firestore.Timestamp.fromDate(reminderAt) : null,
  };
};

const mapForm = (id: string, data: StoredForm) => ({
  id,
  title: data.title,
  description: data.description ?? '',
  visibility: data.visibility,
  questions: data.questions ?? [],
  reminderDaysBefore: data.reminderDaysBefore ?? 0,
  publishAtMs: data.publishAt.toMillis(),
  deadlineMs: data.deadline.toMillis(),
  reminderSentAtMs: data.reminderSentAt?.toMillis(),
});

const getActiveTender = async (uid: string | null) => {
  if (!uid) return null;
  const tender = (await db.collection('users').doc(uid).get()).data() as Tender | undefined;
  return tender && tender.active !== false ? tender : null;
};

const isBoard = (tender: Tender | null) => Boolean(tender?.roles?.includes(Role.BOARD));

const router = express.Router();

// --- Templates (board only). Declared before /:id so "templates" isn't read as a form id. ---

router.get('/templates', async (req, res) => {
  try {
    if (!(await authenticateBoardMemberRequest(req, res))) return;
    const snapshot = await templatesCollection().orderBy('name').get();
    return res.status(200).json({ templates: snapshot.docs.map((d) => ({ id: d.id, ...d.data() })) });
  } catch (error) {
    console.error('Custom form template list error', error);
    return res.status(500).send('Unable to list templates');
  }
});

router.post('/templates', async (req, res) => {
  try {
    if (!(await authenticateBoardMemberRequest(req, res))) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const name = str(body.name);
    if (!name || name.length > LIMITS.titleMax) return res.status(400).send(`name must be 1-${LIMITS.titleMax} characters`);
    const content = parseContent(body);
    if (typeof content === 'string') return res.status(400).send(content);
    const ref = await templatesCollection().add({
      name,
      ...content,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });
    return res.status(201).json({ id: ref.id });
  } catch (error) {
    console.error('Custom form template create error', error);
    return res.status(500).send('Unable to save template');
  }
});

router.delete('/templates/:id', async (req, res) => {
  try {
    if (!(await authenticateBoardMemberRequest(req, res))) return;
    await templatesCollection().doc(req.params.id).delete();
    return res.status(200).json({ ok: true });
  } catch (error) {
    console.error('Custom form template delete error', error);
    return res.status(500).send('Unable to delete template');
  }
});

// --- Open forms for the forms hub: external ones for everyone, internal ones for tenders. ---

router.get('/open', async (req, res) => {
  try {
    const uid = await verifyBearerToken(req);
    const tender = await getActiveTender(uid);
    const now = Date.now();
    const snapshot = await formsCollection().where('deadline', '>', admin.firestore.Timestamp.now()).get();
    const open = snapshot.docs
      .map((d) => ({ id: d.id, data: d.data() as StoredForm }))
      .filter(({ data }) => !data.deleted && data.publishAt.toMillis() <= now)
      .filter(({ data }) => data.visibility === 'external' || tender);

    const forms = await Promise.all(
      open.map(async ({ id, data }) => ({
        ...mapForm(id, data),
        answered:
          data.visibility === 'internal' && uid
            ? (await formsCollection().doc(id).collection('responses').doc(uid).get()).exists
            : false,
      }))
    );
    forms.sort((a, b) => a.deadlineMs - b.deadlineMs);
    return res.status(200).json({ forms });
  } catch (error) {
    console.error('Custom form open list error', error);
    return res.status(500).send('Unable to list forms');
  }
});

// --- Board management ---

router.get('/', async (req, res) => {
  try {
    if (!(await authenticateBoardMemberRequest(req, res))) return;
    const snapshot = await formsCollection().orderBy('publishAt', 'desc').get();
    const live = snapshot.docs.filter((d) => !(d.data() as StoredForm).deleted);
    const forms = await Promise.all(
      live.map(async (d) => ({
        ...mapForm(d.id, d.data() as StoredForm),
        responseCount: (await d.ref.collection('responses').count().get()).data().count,
      }))
    );
    return res.status(200).json({ forms });
  } catch (error) {
    console.error('Custom form list error', error);
    return res.status(500).send('Unable to list forms');
  }
});

router.post('/', async (req, res) => {
  try {
    const uid = await authenticateBoardMemberRequest(req, res);
    if (!uid) return;
    const form = parseForm((req.body ?? {}) as Record<string, unknown>);
    if (typeof form === 'string') return res.status(400).send(form);
    const ref = await formsCollection().add({
      ...form,
      reminderSentAt: null,
      deleted: false,
      createdByRef: db.collection('users').doc(uid),
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    });
    return res.status(201).json({ id: ref.id });
  } catch (error) {
    console.error('Custom form create error', error);
    return res.status(500).send('Unable to create form');
  }
});

router.patch('/:id', async (req, res) => {
  try {
    if (!(await authenticateBoardMemberRequest(req, res))) return;
    const ref = formsCollection().doc(req.params.id);
    const existing = await ref.get();
    if (!existing.exists || (existing.data() as StoredForm).deleted) return res.status(404).send('Form not found');
    const form = parseForm((req.body ?? {}) as Record<string, unknown>);
    if (typeof form === 'string') return res.status(400).send(form);

    // A moved deadline gets a fresh reminder; an unchanged one keeps its "already sent" mark.
    const previousReminderAt = (existing.data() as StoredForm).reminderAt?.toMillis() ?? null;
    const reminderMoved = (form.reminderAt?.toMillis() ?? null) !== previousReminderAt;
    await ref.update({
      ...form,
      ...(reminderMoved ? { reminderSentAt: null } : {}),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    });
    return res.status(200).json({ ok: true });
  } catch (error) {
    console.error('Custom form update error', error);
    return res.status(500).send('Unable to update form');
  }
});

router.delete('/:id', async (req, res) => {
  try {
    if (!(await authenticateBoardMemberRequest(req, res))) return;
    const ref = formsCollection().doc(req.params.id);
    if (!(await ref.get()).exists) return res.status(404).send('Form not found');
    await ref.update({ deleted: true, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
    return res.status(200).json({ ok: true });
  } catch (error) {
    console.error('Custom form delete error', error);
    return res.status(500).send('Unable to delete form');
  }
});

router.get('/:id/responses', async (req, res) => {
  try {
    if (!(await authenticateBoardMemberRequest(req, res))) return;
    const snapshot = await formsCollection()
      .doc(req.params.id)
      .collection('responses')
      .orderBy('submittedAt', 'desc')
      .get();
    const userRefs = snapshot.docs
      .map((d) => d.data().userRef as admin.firestore.DocumentReference | undefined)
      .filter((ref): ref is admin.firestore.DocumentReference => Boolean(ref));
    const users = userRefs.length ? await db.getAll(...userRefs) : [];
    const names = new Map(users.map((u) => [u.id, (u.data() as Tender | undefined)?.displayName]));

    const responses = snapshot.docs.map((d) => {
      const data = d.data();
      const userRef = data.userRef as admin.firestore.DocumentReference | undefined;
      return {
        id: d.id,
        answers: data.answers ?? {},
        respondentName: userRef ? names.get(userRef.id) || 'Unknown tender' : undefined,
        submittedAtMs: (data.submittedAt as admin.firestore.Timestamp | undefined)?.toMillis(),
      };
    });
    return res.status(200).json({ responses });
  } catch (error) {
    console.error('Custom form responses list error', error);
    return res.status(500).send('Unable to list responses');
  }
});

// --- Answering ---

// Loads the form for the answer page. Board members may preview it before it is published.
router.get('/:id', async (req, res) => {
  try {
    const uid = await verifyBearerToken(req);
    const snapshot = await formsCollection().doc(req.params.id).get();
    const data = snapshot.data() as StoredForm | undefined;
    if (!data || data.deleted) return res.status(404).send('Form not found');

    const tender = await getActiveTender(uid);
    if (data.publishAt.toMillis() > Date.now() && !isBoard(tender)) {
      return res.status(404).send('This form is not open yet');
    }
    if (data.visibility === 'internal' && !tender) {
      return res.status(401).send('Sign in to see this form');
    }

    const mine =
      data.visibility === 'internal' && uid
        ? (await snapshot.ref.collection('responses').doc(uid).get()).data()
        : undefined;
    return res.status(200).json({ form: mapForm(snapshot.id, data), myAnswers: mine?.answers ?? null });
  } catch (error) {
    console.error('Custom form load error', error);
    return res.status(500).send('Unable to load form');
  }
});

router.post('/:id/responses', async (req, res) => {
  try {
    const uid = await verifyBearerToken(req);
    const formRef = formsCollection().doc(req.params.id);
    const data = (await formRef.get()).data() as StoredForm | undefined;
    if (!data || data.deleted) return res.status(404).send('Form not found');

    const now = Date.now();
    if (data.publishAt.toMillis() > now) return res.status(400).send('This form is not open yet');
    if (data.deadline.toMillis() <= now) return res.status(400).send('The deadline for this form has passed');

    const answers = parseAnswers(data.questions ?? [], req.body?.answers);
    if (typeof answers === 'string') return res.status(400).send(answers);
    const submittedAt = admin.firestore.FieldValue.serverTimestamp();

    if (data.visibility === 'internal') {
      if (!(await getActiveTender(uid)) || !uid) return res.status(401).send('Sign in to answer this form');
      // One answer per tender: the doc id is the uid, so answering again replaces the old answer.
      await formRef.collection('responses').doc(uid).set({
        answers,
        userRef: db.collection('users').doc(uid),
        submittedAt,
      });
      return res.status(200).json({ id: uid });
    }

    // shortcut: shares the drink builder's per-instance IP throttle; add App Check if forms get spammed.
    if (isThrottled(req)) return res.status(429).send('Too many answers sent. Try again in a few minutes.');
    const ref = await formRef.collection('responses').add({ answers, submittedAt });
    return res.status(201).json({ id: ref.id });
  } catch (error) {
    console.error('Custom form answer error', error);
    return res.status(500).send('Unable to save your answer');
  }
});

export default router;
