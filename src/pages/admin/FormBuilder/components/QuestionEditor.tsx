import { ArrowDownOutlined, ArrowUpOutlined, DeleteOutlined } from "@ant-design/icons";
import { Button, Card, Input, InputNumber, Select, Space, Switch, Typography } from "antd";
import { CUSTOM_FORM_LIMITS, CustomFormQuestion, CustomFormQuestionType } from "../../../../types/types-file";

export const questionTypeLabels: Record<CustomFormQuestionType, string> = {
  short_text: "Short answer",
  long_text: "Paragraph",
  single_choice: "Single choice",
  multiple_choice: "Checkboxes",
  rating: "Rating (slider)",
  image: "Image upload",
};

type QuestionEditorProps = {
  question: CustomFormQuestion;
  index: number;
  count: number;
  // Image answers need a signed-in tender, so external forms can't use them.
  allowImage: boolean;
  onChange: (question: CustomFormQuestion) => void;
  onMove: (offset: -1 | 1) => void;
  onRemove: () => void;
};

export default function QuestionEditor({ question, index, count, allowImage, onChange, onMove, onRemove }: QuestionEditorProps) {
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
            status={question.type === "image" && !allowImage ? "error" : undefined}
            options={Object.entries(questionTypeLabels).map(([value, label]) => ({
              value,
              label,
              disabled: value === "image" && !allowImage,
            }))}
            onChange={(type) =>
              onChange({ ...question, type, options: question.options ?? [], scaleMin: question.scaleMin ?? 1, scaleMax: question.scaleMax ?? 5 })
            }
          />
          {question.type === "rating" && (
            <Space>
              <InputNumber
                style={{ width: 70 }}
                aria-label="Lowest rating"
                precision={0}
                min={-CUSTOM_FORM_LIMITS.ratingBound}
                max={CUSTOM_FORM_LIMITS.ratingBound}
                value={question.scaleMin ?? 1}
                status={(question.scaleMin ?? 1) >= (question.scaleMax ?? 5) ? "error" : undefined}
                onChange={(scaleMin) => scaleMin !== null && onChange({ ...question, scaleMin })}
              />
              <Typography.Text>to</Typography.Text>
              <InputNumber
                style={{ width: 70 }}
                aria-label="Highest rating"
                precision={0}
                min={-CUSTOM_FORM_LIMITS.ratingBound}
                max={CUSTOM_FORM_LIMITS.ratingBound}
                value={question.scaleMax ?? 5}
                status={(question.scaleMin ?? 1) >= (question.scaleMax ?? 5) ? "error" : undefined}
                onChange={(scaleMax) => scaleMax !== null && onChange({ ...question, scaleMax })}
              />
            </Space>
          )}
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
