import { useEffect, useState } from "react";
import { Alert, Drawer, Table, Typography } from "antd";
import type { ColumnsType } from "antd/es/table";
import dayjs from "dayjs";
import { listCustomFormResponses } from "../../../../firebase/api/customForms";
import { CustomForm, CustomFormResponse } from "../../../../types/types-file";
import { useWindowSize } from "../../../../hooks/useWindowSize";
import AnswerImage from "./AnswerImage";

type ResponsesDrawerProps = {
  form: CustomForm;
  onClose: () => void;
};

/** Mount with key={form.id}; it loads that form's responses once. */
export default function ResponsesDrawer({ form, onClose }: ResponsesDrawerProps) {
  const { isMobile } = useWindowSize();
  const [responses, setResponses] = useState<CustomFormResponse[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listCustomFormResponses(form.id)
      .then(setResponses)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "Failed to load responses."));
  }, [form.id]);

  const columns: ColumnsType<CustomFormResponse> = [
    ...(form.visibility === "internal"
      ? [{ title: "Tender", dataIndex: "respondentName", key: "respondent", fixed: "left" as const, width: 160 }]
      : []),
    {
      title: "Sent",
      key: "submittedAt",
      width: 140,
      render: (_: unknown, response) => (response.submittedAt ? dayjs(response.submittedAt).format("DD-MM-YYYY HH:mm") : ""),
    },
    ...form.questions.map((question) => ({
      title: question.label,
      key: question.id,
      width: 220,
      render: (_: unknown, response: CustomFormResponse) => {
        const answer = response.answers[question.id];
        if (question.type === "image" && typeof answer === "string") {
          return <AnswerImage formId={form.id} path={answer} />;
        }
        if (question.type === "rating" && typeof answer === "number") {
          return `${answer} (${question.scaleMin ?? 1} to ${question.scaleMax ?? 5})`;
        }
        return (
          <Typography.Text style={{ whiteSpace: "pre-wrap" }}>
            {Array.isArray(answer) ? answer.join(", ") : answer ?? ""}
          </Typography.Text>
        );
      },
    })),
  ];

  return (
    <Drawer open width={isMobile ? "100%" : "80%"} title={`Responses: ${form.title}`} onClose={onClose}>
      {error && <Alert type="error" message={error} showIcon style={{ marginBottom: 16 }} />}
      <Table<CustomFormResponse>
        rowKey="id"
        loading={!responses && !error}
        dataSource={responses ?? []}
        columns={columns}
        scroll={{ x: "max-content" }}
        pagination={{ pageSize: 50, hideOnSinglePage: true }}
        locale={{ emptyText: "No responses yet" }}
      />
    </Drawer>
  );
}
