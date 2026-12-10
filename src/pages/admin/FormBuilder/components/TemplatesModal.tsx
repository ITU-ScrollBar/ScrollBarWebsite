import { App as AntdApp, Button, List, Modal, Popconfirm, Space } from "antd";
import { deleteCustomFormTemplate } from "../../../../firebase/api/customForms";
import { CustomFormTemplate } from "../../../../types/types-file";

type TemplatesModalProps = {
  open: boolean;
  templates: CustomFormTemplate[];
  onUse: (template: CustomFormTemplate) => void;
  onDeleted: () => void;
  onClose: () => void;
};

export default function TemplatesModal({ open, templates, onUse, onDeleted, onClose }: TemplatesModalProps) {
  const { notification } = AntdApp.useApp();

  const remove = async (template: CustomFormTemplate) => {
    try {
      await deleteCustomFormTemplate(template.id);
      onDeleted();
    } catch (error) {
      notification.error({
        message: "Couldn't delete the template",
        description: error instanceof Error ? error.message : undefined,
      });
    }
  };

  return (
    <Modal open={open} title="New form from template" footer={null} onCancel={onClose}>
      <List
        dataSource={templates}
        locale={{ emptyText: "No templates yet. Use \"Save as template\" in the form editor." }}
        renderItem={(template) => (
          <List.Item
            actions={[
              <Space key="actions">
                <Button type="primary" size="small" onClick={() => onUse(template)}>
                  Use
                </Button>
                <Popconfirm title="Delete this template?" onConfirm={() => remove(template)}>
                  <Button size="small" danger>
                    Delete
                  </Button>
                </Popconfirm>
              </Space>,
            ]}
          >
            <List.Item.Meta title={template.name} description={`${template.questions.length} questions`} />
          </List.Item>
        )}
      />
    </Modal>
  );
}
