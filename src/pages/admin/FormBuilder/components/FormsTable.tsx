import { App as AntdApp, Button, Popconfirm, Space, Table, Tag } from "antd";
import type { ColumnsType } from "antd/es/table";
import dayjs from "dayjs";
import { CustomForm } from "../../../../types/types-file";

type FormsTableProps = {
  forms: CustomForm[];
  loading: boolean;
  onEdit: (form: CustomForm) => void;
  onShowResponses: (form: CustomForm) => void;
  onDelete: (form: CustomForm) => void;
};

const formStatus = (form: CustomForm) => {
  const now = new Date();
  if (now < form.publishAt) return <Tag color="blue">Scheduled</Tag>;
  if (now >= form.deadline) return <Tag>Closed</Tag>;
  if (form.isFull) return <Tag color="orange">Full</Tag>;
  return <Tag color="green">Open</Tag>;
};

const formatDate = (date: Date) => dayjs(date).format("DD-MM-YYYY HH:mm");

export default function FormsTable({ forms, loading, onEdit, onShowResponses, onDelete }: FormsTableProps) {
  const { message } = AntdApp.useApp();

  const copyLink = async (form: CustomForm) => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/forms/${form.id}`);
      message.success("Link copied");
    } catch {
      message.error("Couldn't copy the link");
    }
  };

  const columns: ColumnsType<CustomForm> = [
    { title: "Title", dataIndex: "title", key: "title" },
    {
      title: "Visibility",
      key: "visibility",
      render: (_, form) =>
        form.visibility === "internal" ? <Tag color="gold">Internal</Tag> : <Tag color="purple">External</Tag>,
    },
    { title: "Status", key: "status", render: (_, form) => formStatus(form) },
    { title: "Published", key: "publishAt", render: (_, form) => formatDate(form.publishAt) },
    { title: "Deadline", key: "deadline", render: (_, form) => formatDate(form.deadline) },
    {
      title: "Reminder",
      key: "reminder",
      render: (_, form) =>
        form.reminderDaysBefore
          ? `${form.reminderDaysBefore} day${form.reminderDaysBefore > 1 ? "s" : ""} before${form.reminderSentAt ? " (sent)" : ""}`
          : "Off",
    },
    {
      title: "",
      key: "actions",
      render: (_, form) => (
        <Space wrap>
          <Button size="small" onClick={() => onShowResponses(form)}>
            Responses ({form.responseCount ?? 0}
            {form.maxResponses ? ` / ${form.maxResponses}` : ""})
          </Button>
          <Button size="small" onClick={() => onEdit(form)}>
            Edit
          </Button>
          <Button size="small" onClick={() => copyLink(form)}>
            Copy link
          </Button>
          <Popconfirm title="Delete this form, all its answers and uploaded images? This can't be undone." onConfirm={() => onDelete(form)}>
            <Button size="small" danger>
              Delete
            </Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <Table<CustomForm>
      rowKey="id"
      loading={loading}
      dataSource={forms}
      columns={columns}
      scroll={{ x: "max-content" }}
      pagination={{ pageSize: 20, hideOnSinglePage: true }}
      locale={{ emptyText: "No forms yet" }}
    />
  );
}
