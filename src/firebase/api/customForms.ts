import {
  CustomForm,
  CustomFormAnswers,
  CustomFormContent,
  CustomFormResponse,
  CustomFormTemplate,
} from "../../types/types-file";
import { auth } from "../index";
import { calendarFunctionUrl, callCalendarFunction } from "./common";

const basePath = "/customForms";

type FormHttp = CustomFormContent & {
  id: string;
  publishAtMs: number;
  deadlineMs: number;
  reminderSentAtMs?: number;
  responseCount?: number;
  answered?: boolean;
};

type ResponseHttp = Omit<CustomFormResponse, "submittedAt"> & { submittedAtMs?: number };

export type CustomFormSaveParams = CustomFormContent & { publishAt: Date; deadline: Date };
export type OpenCustomForm = CustomForm & { answered: boolean };

const toForm = ({ publishAtMs, deadlineMs, reminderSentAtMs, ...rest }: FormHttp): CustomForm => ({
  ...rest,
  publishAt: new Date(publishAtMs),
  deadline: new Date(deadlineMs),
  reminderSentAt: reminderSentAtMs ? new Date(reminderSentAtMs) : undefined,
});

const toBody = (form: CustomFormSaveParams) => ({
  ...form,
  publishAt: form.publishAt.toISOString(),
  deadline: form.deadline.toISOString(),
});

export const listCustomForms = async (): Promise<CustomForm[]> => {
  const { forms } = await callCalendarFunction<{ forms: FormHttp[] }>(basePath, {
    method: "GET",
    failureMessage: "Failed to load forms",
  });
  return forms.map(toForm);
};

export const listOpenCustomForms = async (): Promise<OpenCustomForm[]> => {
  const { forms } = await callCalendarFunction<{ forms: FormHttp[] }>(`${basePath}/open`, {
    method: "GET",
    requireAuth: false,
    failureMessage: "Failed to load forms",
  });
  return forms.map((form) => ({ ...toForm(form), answered: form.answered === true }));
};

export const createCustomForm = (form: CustomFormSaveParams) =>
  callCalendarFunction<{ id: string }>(basePath, {
    method: "POST",
    body: toBody(form),
    failureMessage: "Failed to create form",
  });

export const updateCustomForm = (id: string, form: CustomFormSaveParams) =>
  callCalendarFunction(`${basePath}/${id}`, {
    method: "PATCH",
    body: toBody(form),
    failureMessage: "Failed to update form",
  });

export const deleteCustomForm = (id: string) =>
  callCalendarFunction(`${basePath}/${id}`, { method: "DELETE", failureMessage: "Failed to delete form" });

export const listCustomFormResponses = async (id: string): Promise<CustomFormResponse[]> => {
  const { responses } = await callCalendarFunction<{ responses: ResponseHttp[] }>(
    `${basePath}/${id}/responses`,
    { method: "GET", failureMessage: "Failed to load responses" }
  );
  return responses.map(({ submittedAtMs, ...rest }) => ({
    ...rest,
    submittedAt: submittedAtMs ? new Date(submittedAtMs) : undefined,
  }));
};

export const getCustomFormForAnswering = async (
  id: string
): Promise<{ form: CustomForm; myAnswers: CustomFormAnswers | null }> => {
  const { form, myAnswers } = await callCalendarFunction<{ form: FormHttp; myAnswers: CustomFormAnswers | null }>(
    `${basePath}/${id}`,
    { method: "GET", requireAuth: false, failureMessage: "Failed to load form" }
  );
  return { form: toForm(form), myAnswers };
};

export const submitCustomFormAnswers = (id: string, answers: CustomFormAnswers) =>
  callCalendarFunction(`${basePath}/${id}/responses`, {
    method: "POST",
    body: { answers },
    requireAuth: false,
    failureMessage: "Failed to send your answers",
  });

export const listCustomFormTemplates = async (): Promise<CustomFormTemplate[]> => {
  const { templates } = await callCalendarFunction<{ templates: CustomFormTemplate[] }>(`${basePath}/templates`, {
    method: "GET",
    failureMessage: "Failed to load templates",
  });
  return templates;
};

export const createCustomFormTemplate = (template: Omit<CustomFormTemplate, "id">) =>
  callCalendarFunction<{ id: string }>(`${basePath}/templates`, {
    method: "POST",
    body: template,
    failureMessage: "Failed to save template",
  });

export const deleteCustomFormTemplate = (id: string) =>
  callCalendarFunction(`${basePath}/templates/${id}`, {
    method: "DELETE",
    failureMessage: "Failed to delete template",
  });

// The function opens an upload session for the image, then the browser sends the file straight to it.
export const uploadCustomFormImage = async (formId: string, questionId: string, file: File): Promise<string> => {
  const { path, uploadUrl } = await callCalendarFunction<{ path: string; uploadUrl: string }>(
    `${basePath}/${formId}/uploads`,
    {
      method: "POST",
      body: { questionId, contentType: file.type, size: file.size },
      failureMessage: "Failed to start the upload",
    }
  );
  const response = await fetch(uploadUrl, { method: "PUT", headers: { "Content-Type": file.type }, body: file });
  if (!response.ok) throw new Error("Uploading the image failed. Please try again.");
  return path;
};

/** Loads an answer's image for the board as an object URL; revoke it when done. */
export const fetchCustomFormImage = async (formId: string, path: string): Promise<string> => {
  await auth.authStateReady();
  const token = await auth.currentUser?.getIdToken();
  const response = await fetch(`${calendarFunctionUrl}${basePath}/${formId}/files?path=${encodeURIComponent(path)}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!response.ok) throw new Error("Failed to load the image");
  return URL.createObjectURL(await response.blob());
};
