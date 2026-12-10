import { useState } from "react";
import { Alert, App as AntdApp, Button, Layout, Space, Typography } from "antd";
import { Content } from "antd/es/layout/layout";
import { PlusOutlined } from "@ant-design/icons";
import useCustomForms from "../../hooks/useCustomForms";
import { deleteCustomForm } from "../../firebase/api/customForms";
import { CustomForm, CustomFormTemplate } from "../../types/types-file";
import FormEditorDrawer, { FormDraft, emptyDraft } from "./FormBuilder/components/FormEditorDrawer";
import FormsTable from "./FormBuilder/components/FormsTable";
import ResponsesDrawer from "./FormBuilder/components/ResponsesDrawer";
import TemplatesModal from "./FormBuilder/components/TemplatesModal";

const { Title, Text } = Typography;

/** Board page for building forms, scheduling them and reading the answers. */
export default function FormBuilderPage() {
  const { notification } = AntdApp.useApp();
  const { forms, templates, loading, error, reload } = useCustomForms();
  // The editor reads its draft on mount, so each opening gets a fresh key.
  const [editing, setEditing] = useState<{ key: number; draft: FormDraft } | null>(null);
  const [viewing, setViewing] = useState<CustomForm | null>(null);
  const [pickingTemplate, setPickingTemplate] = useState(false);

  const edit = (draft: FormDraft) => setEditing({ key: Date.now(), draft });

  const applyTemplate = ({ title, description, visibility, questions, reminderDaysBefore, maxResponses, targetTeamIds }: CustomFormTemplate) => {
    setPickingTemplate(false);
    // Fresh question ids, so answers to the new form never share keys with another form's.
    edit({
      ...emptyDraft(),
      title,
      description,
      visibility,
      reminderDaysBefore,
      // Templates saved before these settings existed lack them.
      maxResponses: maxResponses ?? 0,
      targetTeamIds: targetTeamIds ?? [],
      questions: questions.map((q) => ({ ...q, id: crypto.randomUUID() })),
    });
  };

  const remove = async (form: CustomForm) => {
    try {
      await deleteCustomForm(form.id);
      await reload();
    } catch (err) {
      notification.error({ message: "Couldn't delete the form", description: err instanceof Error ? err.message : undefined });
    }
  };

  return (
    <Layout style={{ minHeight: "100vh", background: "#f5f5f5" }}>
      <Content style={{ padding: "24px 16px 32px" }}>
        <Title level={3} style={{ marginBottom: 8 }}>
          Form Builder
        </Title>
        <Text type="secondary" style={{ display: "block", marginBottom: 16 }}>
          Internal forms show up for signed-in tenders under Forms. External forms can be answered by anyone with the link.
        </Text>
        <Space wrap style={{ marginBottom: 16 }}>
          <Button type="primary" icon={<PlusOutlined />} onClick={() => edit(emptyDraft())}>
            New form
          </Button>
          <Button onClick={() => setPickingTemplate(true)}>New from template</Button>
        </Space>
        {error && <Alert type="error" message={error} showIcon style={{ marginBottom: 16 }} />}
        <FormsTable
          forms={forms}
          loading={loading}
          onEdit={({ id, title, description, visibility, questions, reminderDaysBefore, maxResponses, targetTeamIds, publishAt, deadline }) =>
            edit({ id, title, description, visibility, questions, reminderDaysBefore, maxResponses, targetTeamIds, publishAt, deadline })
          }
          onShowResponses={setViewing}
          onDelete={remove}
        />
      </Content>

      {editing && (
        <FormEditorDrawer
          key={editing.key}
          initial={editing.draft}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void reload();
          }}
          onTemplateSaved={() => void reload()}
        />
      )}
      {viewing && <ResponsesDrawer key={viewing.id} form={viewing} onClose={() => setViewing(null)} />}
      <TemplatesModal
        open={pickingTemplate}
        templates={templates}
        onUse={applyTemplate}
        onDeleted={() => void reload()}
        onClose={() => setPickingTemplate(false)}
      />
    </Layout>
  );
}
