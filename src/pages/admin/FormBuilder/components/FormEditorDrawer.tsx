import { useState } from "react";
import { App as AntdApp, Button, DatePicker, Drawer, Input, InputNumber, Modal, Radio, Select, Space, Typography } from "antd";
import { PlusOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import {
  CustomFormSaveParams,
  createCustomForm,
  createCustomFormTemplate,
  updateCustomForm,
} from "../../../../firebase/api/customForms";
import { CUSTOM_FORM_LIMITS, CustomFormQuestion } from "../../../../types/types-file";
import { useWindowSize } from "../../../../hooks/useWindowSize";
import { useTeamContext } from "../../../../contexts/TeamContext";
import QuestionEditor from "./QuestionEditor";

const { Text } = Typography;

export type FormDraft = CustomFormSaveParams & { id?: string };

const newQuestion = (): CustomFormQuestion => ({
  id: crypto.randomUUID(),
  label: "",
  type: "short_text",
  required: false,
});

export const emptyDraft = (): FormDraft => ({
  title: "",
  description: "",
  visibility: "internal",
  questions: [newQuestion()],
  reminderDaysBefore: 0,
  maxResponses: 0,
  targetTeamIds: [],
  publishAt: new Date(),
  deadline: dayjs().add(7, "day").startOf("hour").toDate(),
});

type FormEditorDrawerProps = {
  initial: FormDraft;
  onClose: () => void;
  onSaved: () => void;
  onTemplateSaved: () => void;
};

const errorText = (error: unknown) => (error instanceof Error ? error.message : "Something went wrong.");

/** Mount it with a new key per form being edited, since the draft is only read on mount. */
export default function FormEditorDrawer({ initial, onClose, onSaved, onTemplateSaved }: FormEditorDrawerProps) {
  const { message, notification } = AntdApp.useApp();
  const { isMobile } = useWindowSize();
  const { teamState } = useTeamContext();
  const [draft, setDraft] = useState<FormDraft>(initial);
  const [saving, setSaving] = useState(false);
  const [templateName, setTemplateName] = useState<string | null>(null);

  const update = (patch: Partial<FormDraft>) => setDraft({ ...draft, ...patch });
  const setQuestion = (index: number, question: CustomFormQuestion) =>
    update({ questions: draft.questions.map((q, i) => (i === index ? question : q)) });
  const moveQuestion = (index: number, offset: -1 | 1) => {
    const questions = [...draft.questions];
    [questions[index], questions[index + offset]] = [questions[index + offset], questions[index]];
    update({ questions });
  };

  const save = async () => {
    setSaving(true);
    try {
      const { id, ...form } = draft;
      if (id) {
        await updateCustomForm(id, form);
      } else {
        await createCustomForm(form);
      }
      message.success("Form saved");
      onSaved();
    } catch (error) {
      notification.error({ message: "Couldn't save the form", description: errorText(error) });
    } finally {
      setSaving(false);
    }
  };

  const saveTemplate = async () => {
    try {
      const { title, description, visibility, questions, reminderDaysBefore, maxResponses, targetTeamIds } = draft;
      await createCustomFormTemplate({
        name: templateName?.trim() ?? "",
        title,
        description,
        visibility,
        questions,
        reminderDaysBefore,
        maxResponses,
        targetTeamIds,
      });
      message.success("Template saved");
      setTemplateName(null);
      onTemplateSaved();
    } catch (error) {
      notification.error({ message: "Couldn't save the template", description: errorText(error) });
    }
  };

  return (
    <Drawer
      open
      width={isMobile ? "100%" : 640}
      title={draft.id ? "Edit form" : "New form"}
      onClose={onClose}
      extra={
        <Space>
          <Button onClick={() => setTemplateName(draft.title)}>Save as template</Button>
          <Button type="primary" loading={saving} onClick={save}>
            Save
          </Button>
        </Space>
      }
    >
      <Space direction="vertical" size="middle" style={{ width: "100%" }}>
        <Input
          size="large"
          placeholder="Form title"
          value={draft.title}
          maxLength={CUSTOM_FORM_LIMITS.titleMax}
          onChange={(e) => update({ title: e.target.value })}
        />
        <Input.TextArea
          placeholder="Description (optional)"
          autoSize={{ minRows: 2, maxRows: 6 }}
          value={draft.description}
          maxLength={CUSTOM_FORM_LIMITS.descriptionMax}
          onChange={(e) => update({ description: e.target.value })}
        />

        <div>
          <Text strong>Who can see it</Text>
          <br />
          <Radio.Group
            value={draft.visibility}
            onChange={(e) =>
              update({
                visibility: e.target.value,
                ...(e.target.value === "external" ? { reminderDaysBefore: 0, targetTeamIds: [] } : {}),
              })
            }
            options={[
              { value: "internal", label: "Internal (signed-in tenders)" },
              { value: "external", label: "External (everyone with the link)" },
            ]}
          />
        </div>

        <Space wrap size="large">
          <div>
            <Text strong>Published from</Text>
            <br />
            <DatePicker
              showTime
              format="DD-MM-YYYY HH:mm"
              allowClear={false}
              value={dayjs(draft.publishAt)}
              onChange={(value) => value && update({ publishAt: value.toDate() })}
            />
          </div>
          <div>
            <Text strong>Deadline</Text>
            <br />
            <DatePicker
              showTime
              format="DD-MM-YYYY HH:mm"
              allowClear={false}
              value={dayjs(draft.deadline)}
              onChange={(value) => value && update({ deadline: value.toDate() })}
            />
          </div>
        </Space>

        <div>
          <Text strong>Reminder email to tenders who haven't answered</Text>
          <br />
          <Select
            style={{ width: 220 }}
            value={draft.reminderDaysBefore}
            disabled={draft.visibility === "external"}
            onChange={(reminderDaysBefore) => update({ reminderDaysBefore })}
            options={[
              { value: 0, label: "Off" },
              { value: 1, label: "1 day before the deadline" },
              { value: 2, label: "2 days before the deadline" },
            ]}
          />
          {draft.visibility === "external" && (
            <Text type="secondary" style={{ display: "block" }}>
              Only internal forms can send reminders.
            </Text>
          )}
        </div>

        {draft.visibility === "internal" && (
          <div>
            <Text strong>Teams</Text>
            <Select
              mode="multiple"
              allowClear
              style={{ width: "100%" }}
              placeholder="All tenders"
              value={draft.targetTeamIds}
              onChange={(targetTeamIds: string[]) => update({ targetTeamIds })}
              options={teamState.teams.map((team) => ({ value: team.id, label: team.name }))}
              optionFilterProp="label"
            />
            <Text type="secondary" style={{ display: "block" }}>
              Only members of these teams see the form and get the reminder. Leave empty for everyone.
            </Text>
          </div>
        )}

        <div>
          <Text strong>Close after this many answers</Text>
          <br />
          <InputNumber
            min={0}
            max={CUSTOM_FORM_LIMITS.maxResponsesMax}
            precision={0}
            placeholder="No limit"
            value={draft.maxResponses || null}
            onChange={(value) => update({ maxResponses: value ?? 0 })}
          />
          <Text type="secondary" style={{ display: "block" }}>
            Leave empty for no limit. The deadline still applies.
          </Text>
        </div>

        <Text strong>Questions</Text>
        {draft.questions.map((question, index) => (
          <QuestionEditor
            key={question.id}
            question={question}
            index={index}
            count={draft.questions.length}
            allowImage={draft.visibility === "internal"}
            onChange={(next) => setQuestion(index, next)}
            onMove={(offset) => moveQuestion(index, offset)}
            onRemove={() => update({ questions: draft.questions.filter((_, i) => i !== index) })}
          />
        ))}
        <Button
          block
          type="dashed"
          icon={<PlusOutlined />}
          disabled={draft.questions.length >= CUSTOM_FORM_LIMITS.questionsMax}
          onClick={() => update({ questions: [...draft.questions, newQuestion()] })}
        >
          Add question
        </Button>
      </Space>

      <Modal
        title="Save as template"
        open={templateName !== null}
        okText="Save template"
        onOk={saveTemplate}
        onCancel={() => setTemplateName(null)}
      >
        <Text type="secondary">Saves the questions and settings, not the dates, so you can reuse them later.</Text>
        <Input
          style={{ marginTop: 12 }}
          placeholder="Template name"
          value={templateName ?? ""}
          maxLength={CUSTOM_FORM_LIMITS.titleMax}
          onChange={(e) => setTemplateName(e.target.value)}
        />
      </Modal>
    </Drawer>
  );
}
