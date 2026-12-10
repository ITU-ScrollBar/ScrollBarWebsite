import { ArrowDownOutlined, ArrowUpOutlined, DeleteOutlined } from "@ant-design/icons";
import { Button, Card, Input, Select, Space, Switch, Typography } from "antd";
import { CUSTOM_FORM_LIMITS, CustomFormQuestion, CustomFormQuestionType } from "../../../../types/types-file";

export const questionTypeLabels: Record<CustomFormQuestionType, string> = {
  short_text: "Short answer",
  long_text: "Paragraph",
  single_choice: "Single choice",
  multiple_choice: "Checkboxes",
};

type QuestionEditorProps = {
  question: CustomFormQuestion;
  index: number;
  count: number;
  onChange: (question: CustomFormQuestion) => void;
  onMove: (offset: -1 | 1) => void;
  onRemove: () => void;
};

export default function QuestionEditor({ question, index, count, onChange, onMove, onRemove }: QuestionEditorProps) {
  const isChoice = question.type === "single_choice" || question.type === "multiple_choice";

  return (
    <Card
      size="small"
      title={`Question ${index + 1}`}
      extra={
        <Space size={0}>
          <Button type="text" icon={<ArrowUpOutlined />} disabled={index === 0} onClick={() => onMove(-1)} aria-label="Move up" />
          <Button type="text" icon={<ArrowDownOutlined />} disabled={index === count - 1} onClick={() => onMove(1)} aria-label="Move down" />
          <Button type="text" danger icon={<DeleteOutlined />} onClick={onRemove} aria-label="Remove question" />
        </Space>
      }
    >
      <Space direction="vertical" style={{ width: "100%" }}>
        <Input
          placeholder="Question"
          value={question.label}
          maxLength={CUSTOM_FORM_LIMITS.labelMax}
          onChange={(e) => onChange({ ...question, label: e.target.value })}
        />
        <Space wrap>
          <Select<CustomFormQuestionType>
            style={{ width: 170 }}
            value={question.type}
            options={Object.entries(questionTypeLabels).map(([value, label]) => ({ value, label }))}
            onChange={(type) => onChange({ ...question, type, options: question.options ?? [] })}
          />
          <Space>
            <Switch size="small" checked={question.required} onChange={(required) => onChange({ ...question, required })} />
            <Typography.Text>Required</Typography.Text>
          </Space>
        </Space>
        {isChoice && (
          <Select
            mode="tags"
            style={{ width: "100%" }}
            placeholder="Type an option and press Enter"
            value={question.options ?? []}
            open={false}
            onChange={(options: string[]) => onChange({ ...question, options })}
          />
        )}
      </Space>
    </Card>
  );
}
