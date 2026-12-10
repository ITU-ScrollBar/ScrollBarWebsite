import express from 'express';
import * as admin from 'firebase-admin';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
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
import { resolveStorageBucketName } from '../dataRetention/common';

const db = admin.firestore();
const dayMs = 24 * 60 * 60 * 1000;

const formsCollection = () => db.collection('env').doc(resolveEnv()).collection('customForms');
const templatesCollection = () =>
  db.collection('env').doc(resolveEnv()).collection('customFormTemplates');

type StoredForm = CustomFormContent & {
  publishAt: Timestamp;
  deadline: Timestamp;
  reminderAt?: Timestamp | null;
  reminderSentAt?: Timestamp | null;
  deleted?: boolean;
};

const questionTypes = ['short_text', 'long_text', 'single_choice', 'multiple_choice', 'rating', 'image'];
// No HEIC: most browsers can't show it to the board.
export const imageTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const getBucket = () => admin.storage().bucket(resolveStorageBucketName());
// Every image answer for a form lives under this folder, one subfolder per tender.
const uploadFolder = (formId: string) => `customForms/${resolveEnv()}/${formId}/`;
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
  const maxResponses = body.maxResponses ?? 0;
  if (!Number.isInteger(maxResponses) || (maxResponses as number) < 0 || (maxResponses as number) > LIMITS.maxResponsesMax) {
    return `maxResponses must be a whole number from 0 to ${LIMITS.maxResponsesMax}`;
  }
  const rawTeams = body.targetTeamIds ?? [];
  if (!Array.isArray(rawTeams) || rawTeams.length > LIMITS.targetTeamsMax || !rawTeams.every((t) => typeof t === 'string' && t)) {
    return 'targetTeamIds must be a list of team ids';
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
    if (question.type === 'rating') {
      const min = raw.scaleMin ?? 1;
      const max = raw.scaleMax;
      const inRange = (n: unknown) => Number.isInteger(n) && Math.abs(n as number) <= LIMITS.ratingBound;
      if (!inRange(min) || !inRange(max) || (min as number) >= (max as number)) {
        return `"${label}" needs whole-number bounds from -${LIMITS.ratingBound} to ${LIMITS.ratingBound}, lower below upper`;
      }
      question.scaleMin = min as number;
      question.scaleMax = max as number;
    }
    // Signed-out visitors can't upload files, so image answers are for internal forms only.
    if (question.type === 'image' && body.visibility !== 'internal') return `"${label}": image answers need an internal form`;
    questions.push(question);
  }

  return {
    title,
    description,
    visibility: body.visibility,
    questions,
    reminderDaysBefore: body.reminderDaysBefore,
    maxResponses: maxResponses as number,
    targetTeamIds: body.visibility === 'internal' ? [...new Set(rawTeams as string[])] : [],
  };
};

// imageFolder is where this respondent's uploads must live; image answers pointing elsewhere are refused.
export const parseAnswers = (
  questions: CustomFormQuestion[],
  raw: unknown,
  imageFolder: string
): CustomFormAnswers | string => {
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
    if (question.type === 'rating') {
      if (value === undefined || value === null || value === '') {
        if (question.required) return `"${question.label}" is required`;
        continue;
      }
      const min = question.scaleMin ?? 1;
      const max = question.scaleMax ?? 5;
      if (!Number.isInteger(value) || (value as number) < min || (value as number) > max) {
        return `"${question.label}" must be a rating from ${min} to ${max}`;
      }
      answers[question.id] = value as number;
      continue;
    }
    const text = str(value);
    if (question.required && !text) return `"${question.label}" is required`;
    if (text.length > LIMITS.answerMax) return `"${question.label}" is over ${LIMITS.answerMax} characters`;
    if (question.type === 'single_choice' && text && !question.options?.includes(text)) {
      return `"${question.label}" has an option that doesn't exist`;
    }
    if (question.type === 'image' && text && (!text.startsWith(imageFolder) || text.includes('..'))) {
      return `"${question.label}" has an image that wasn't uploaded to this form`;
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
    publishAt: Timestamp.fromDate(publishAt),
    deadline: Timestamp.fromDate(deadline),
    reminderAt: reminderAt ? Timestamp.fromDate(reminderAt) : null,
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
  maxResponses: data.maxResponses ?? 0,
  targetTeamIds: data.targetTeamIds ?? [],
});

const countResponses = async (formId: string) =>
  (await formsCollection().doc(formId).collection('responses').count().get()).data().count;

const isFull = async (formId: string, data: StoredForm) =>
  Boolean(data.maxResponses) && (await countResponses(formId)) >= data.maxResponses;

// Internal forms are for active tenders in the target teams (all tenders when no team is picked).
const isInAudience = (data: StoredForm, tender: Tender | null) =>
  data.visibility === 'external' ||
  Boolean(tender && (!data.targetTeamIds?.length || data.targetTeamIds.some((id) => tender.teamIds?.includes(id))));

// Checks that each image answer is a real image under the size cap. Returns an error message or null.
const checkImages = async (questions: CustomFormQuestion[], answers: CustomFormAnswers) => {
  for (const question of questions.filter((q) => q.type === 'image')) {
    const path = answers[question.id];
    if (typeof path !== 'string') continue;
    const file = getBucket().file(path);
    const [exists] = await file.exists();
    if (!exists) return `"${question.label}": the image hasn't finished uploading`;
    const [meta] = await file.getMetadata();
    if (Number(meta.size ?? 0) > LIMITS.imageMaxBytes || !imageTypes.includes(String(meta.contentType))) {
      return `"${question.label}": the image must be a picture of at most 5 MB`;
    }
  }
  return null;
};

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
      createdAt: FieldValue.serverTimestamp(),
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
    const snapshot = await formsCollection().where('deadline', '>', Timestamp.now()).get();
    const open = snapshot.docs
      .map((d) => ({ id: d.id, data: d.data() as StoredForm }))
      .filter(({ data }) => !data.deleted && data.publishAt.toMillis() <= now)
      .filter(({ data }) => isInAudience(data, tender));

    const forms = await Promise.all(
      open.map(async ({ id, data }) => ({
        ...mapForm(id, data),
        isFull: await isFull(id, data),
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

// Shared with the MCP connector: every form that isn't deleted, newest first, with answer counts.
export const listForms = async () => {
  const snapshot = await formsCollection().orderBy('publishAt', 'desc').get();
  const live = snapshot.docs.filter((d) => !(d.data() as StoredForm).deleted);
  return Promise.all(
    live.map(async (d) => {
      const data = d.data() as StoredForm;
      const responseCount = await countResponses(d.id);
      return { ...mapForm(d.id, data), responseCount, isFull: Boolean(data.maxResponses) && responseCount >= data.maxResponses };
    })
  );
};

router.get('/', async (req, res) => {
  try {
    if (!(await authenticateBoardMemberRequest(req, res))) return;
    return res.status(200).json({ forms: await listForms() });
  } catch (error) {
    console.error('Custom form list error', error);
    return res.status(500).send('Unable to list forms');
  }
});

// Shared with the MCP connector. Returns the new form's id, or an error message for a bad payload.
export const createForm = async (body: Record<string, unknown>, uid: string): Promise<{ id: string } | string> => {
  const form = parseForm(body);
  if (typeof form === 'string') return form;
  const ref = await formsCollection().add({
    ...form,
    reminderSentAt: null,
    deleted: false,
    createdByRef: db.collection('users').doc(uid),
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  return { id: ref.id };
};

router.post('/', async (req, res) => {
  try {
    const uid = await authenticateBoardMemberRequest(req, res);
    if (!uid) return;
    const created = await createForm((req.body ?? {}) as Record<string, unknown>, uid);
    if (typeof created === 'string') return res.status(400).send(created);
    return res.status(201).json(created);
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

    // A reminder moved to a time still ahead goes out again; otherwise an edit never re-sends it.
    const previousReminderAt = (existing.data() as StoredForm).reminderAt?.toMillis() ?? null;
    const nextReminderAt = form.reminderAt?.toMillis() ?? null;
    const reminderMoved = nextReminderAt !== previousReminderAt && (nextReminderAt ?? 0) > Date.now();
    await ref.update({
      ...form,
      ...(reminderMoved ? { reminderSentAt: null } : {}),
      updatedAt: FieldValue.serverTimestamp(),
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
    // Deleting a form removes everything with it: uploaded images first, then the form and its responses.
    await getBucket().deleteFiles({ prefix: uploadFolder(ref.id) });
    await db.recursiveDelete(ref);
    return res.status(200).json({ ok: true });
  } catch (error) {
    console.error('Custom form delete error', error);
    return res.status(500).send('Unable to delete form');
  }
});

router.get('/:id/responses', async (req, res) => {
  try {
    if (!(await authenticateBoardMemberRequest(req, res))) return;
    return res.status(200).json({ responses: await listResponses(req.params.id) });
  } catch (error) {
    console.error('Custom form responses list error', error);
    return res.status(500).send('Unable to list responses');
  }
});

// Shared with the MCP connector: a form's answers, newest first, with internal respondents' names.
export const listResponses = async (formId: string) => {
  const snapshot = await formsCollection()
    .doc(formId)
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
      submittedAtMs: (data.submittedAt as Timestamp | undefined)?.toMillis(),
    };
  });
  return responses;
};

// Streams an uploaded image to a board member. Images aren't readable from the browser directly.
router.get('/:id/files', async (req, res) => {
  try {
    if (!(await authenticateBoardMemberRequest(req, res))) return;
    const path = typeof req.query.path === 'string' ? req.query.path : '';
    if (!path.startsWith(uploadFolder(req.params.id)) || path.includes('..')) return res.status(400).send('Invalid file');
    const file = getBucket().file(path);
    const [meta] = await file.getMetadata();
    res.setHeader('Content-Type', String(meta.contentType ?? 'application/octet-stream'));
    res.setHeader('Cache-Control', 'private, max-age=3600');
    file.createReadStream().on('error', () => res.destroy()).pipe(res);
    return;
  } catch (error) {
    console.error('Custom form file read error', error);
    return res.status(404).send('File not found');
  }
});

// --- Answering ---

// Starts an image upload for an image question: returns a one-off URL the browser PUTs the file to.
router.post('/:id/uploads', async (req, res) => {
  try {
    const uid = await verifyBearerToken(req);
    const data = (await formsCollection().doc(req.params.id).get()).data() as StoredForm | undefined;
    if (!data || data.deleted) return res.status(404).send('Form not found');
    if (!uid || !isInAudience(data, await getActiveTender(uid)) || data.visibility !== 'internal') {
      return res.status(401).send('Sign in to answer this form');
    }
    const now = Date.now();
    if (data.publishAt.toMillis() > now || data.deadline.toMillis() <= now) return res.status(400).send('This form is closed');

    const { questionId, contentType, size } = (req.body ?? {}) as Record<string, unknown>;
    const question = data.questions?.find((q) => q.id === questionId && q.type === 'image');
    if (!question) return res.status(400).send('That question does not take images');
    if (!imageTypes.includes(contentType as string)) return res.status(400).send('Upload a JPG, PNG, WebP or GIF image');
    if (typeof size !== 'number' || size <= 0 || size > LIMITS.imageMaxBytes) return res.status(400).send('Images can be at most 5 MB');

    // shortcut: uploads never followed by a submit stay in storage; clean them up if that ever adds up.
    const path = `${uploadFolder(req.params.id)}${uid}/${question.id}-${now}`;
    const [uploadUrl] = await getBucket().file(path).createResumableUpload({
      origin: req.headers.origin,
      metadata: { contentType: contentType as string },
    });
    return res.status(200).json({ path, uploadUrl });
  } catch (error) {
    console.error('Custom form upload start error', error);
    return res.status(500).send('Unable to start the upload');
  }
});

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
    if (!isInAudience(data, tender) && !isBoard(tender)) {
      return res.status(403).send("This form is for other teams");
    }

    const mine =
      data.visibility === 'internal' && uid
        ? (await snapshot.ref.collection('responses').doc(uid).get()).data()
        : undefined;
    return res.status(200).json({
      form: { ...mapForm(snapshot.id, data), isFull: await isFull(snapshot.id, data) },
      myAnswers: mine?.answers ?? null,
    });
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

    const internal = data.visibility === 'internal';
    if (internal && (!uid || !isInAudience(data, await getActiveTender(uid)))) {
      return res.status(uid ? 403 : 401).send(uid ? 'This form is for other teams' : 'Sign in to answer this form');
    }
    // shortcut: shares the drink builder's per-instance IP throttle; add App Check if forms get spammed.
    if (!internal && isThrottled(req)) return res.status(429).send('Too many answers sent. Try again in a few minutes.');

    const answers = parseAnswers(data.questions ?? [], req.body?.answers, `${uploadFolder(formRef.id)}${uid}/`);
    if (typeof answers === 'string') return res.status(400).send(answers);
    const imageError = await checkImages(data.questions ?? [], answers);
    if (imageError) return res.status(400).send(imageError);

    // One answer per tender on internal forms: the doc id is the uid, so answering again replaces it.
    const responseRef = internal ? formRef.collection('responses').doc(uid!) : formRef.collection('responses').doc();
    const full = await db.runTransaction(async (tx) => {
      // Counted in the transaction so the last free spot can't be taken twice. Changing an answer is always allowed.
      if (data.maxResponses && !(await tx.get(responseRef)).exists) {
        await tx.get(formRef);
        const count = (await tx.get(formRef.collection('responses').count())).data().count;
        if (count >= data.maxResponses) return true;
        // Writing the form doc makes concurrent new answers conflict and retry, so the count stays exact.
        tx.update(formRef, { lastAnsweredAt: FieldValue.serverTimestamp() });
      }
      tx.set(responseRef, {
        answers,
        ...(internal ? { userRef: db.collection('users').doc(uid!) } : {}),
        submittedAt: FieldValue.serverTimestamp(),
      });
      return false;
    });
    if (full) return res.status(400).send('This form is full');
    return res.status(internal ? 200 : 201).json({ id: responseRef.id });
  } catch (error) {
    console.error('Custom form answer error', error);
    return res.status(500).send('Unable to save your answer');
  }
});

export default router;
