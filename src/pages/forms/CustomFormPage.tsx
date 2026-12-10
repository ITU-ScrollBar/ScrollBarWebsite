import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Alert, App as AntdApp, Button, Card, Checkbox, Col, Form, Input, Layout, Radio, Result, Row, Slider, Space, Typography } from "antd";
import dayjs from "dayjs";
import { useAuth } from "../../contexts/AuthContext";
import { getCustomFormForAnswering, submitCustomFormAnswers } from "../../firebase/api/customForms";
import { Loading } from "../../components/Loading";
import ImageAnswerInput from "./components/ImageAnswerInput";
import { CUSTOM_FORM_LIMITS, CustomForm, CustomFormAnswers, CustomFormQuestion } from "../../types/types-file";

const { Content } = Layout;
const { Title, Paragraph, Text } = Typography;

const renderField = (formId: string, question: CustomFormQuestion, disabled: boolean) => {
  switch (question.type) {
    case "rating":
      return <RatingInput min={question.scaleMin ?? 1} max={question.scaleMax ?? 5} disabled={disabled} />;
    case "image":
      return <ImageAnswerInput formId={formId} questionId={question.id} disabled={disabled} />;
    case "long_text":
      return <Input.TextArea autoSize={{ minRows: 3, maxRows: 10 }} maxLength={CUSTOM_FORM_LIMITS.answerMax} disabled={disabled} />;
    case "single_choice":
      return (
        <Radio.Group disabled={disabled}>
          <Space direction="vertical">
            {question.options?.map((option) => <Radio key={option} value={option}>{option}</Radio>)}
          </Space>
        </Radio.Group>
      );
    case "multiple_choice":
      return (
        <Checkbox.Group disabled={disabled}>
          <Space direction="vertical">
            {question.options?.map((option) => <Checkbox key={option} value={option}>{option}</Checkbox>)}
          </Space>
        </Checkbox.Group>
      );
    default:
      return <Input maxLength={CUSTOM_FORM_LIMITS.answerMax} disabled={disabled} />;
  }
};

// The slider rests at its minimum before anyone touches it, so say whether a rating has actually been picked.
const RatingInput = ({ min, max, disabled, value, onChange }: { min: number; max: number; disabled: boolean; value?: number; onChange?: (v: number) => void }) => (
  <div style={{ maxWidth: 400 }}>
    <Slider min={min} max={max} marks={{ [min]: String(min), [max]: String(max) }} disabled={disabled} value={value ?? min} onChange={onChange} />
    <Text type={value === undefined ? "secondary" : undefined}>
      {value === undefined ? "Not rated yet: drag or click the slider" : `Your rating: ${value} (${min} to ${max})`}
    </Text>
  </div>
);

/** Answer page for a board-built form. External forms work signed out; internal ones need a tender. */
export default function CustomFormPage() {
  const { formId = "" } = useParams();
  const { authUid } = useAuth();
  const navigate = useNavigate();
  const { message } = AntdApp.useApp();
  const [form, setForm] = useState<CustomForm | null>(null);
  const [myAnswers, setMyAnswers] = useState<CustomFormAnswers | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);

  useEffect(() => {
    getCustomFormForAnswering(formId)
      .then((result) => {
        setForm(result.form);
        setMyAnswers(result.myAnswers);
        setError(null);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "Failed to load the form."));
  }, [formId, authUid]);

  const onFinish = async (values: CustomFormAnswers) => {
    setSubmitting(true);
    try {
      await submitCustomFormAnswers(formId, values);
      setSent(true);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "Failed to send your answers.");
    } finally {
      setSubmitting(false);
    }
  };

  const closed = form ? new Date() >= form.deadline : false;
  const notPublished = form ? new Date() < form.publishAt : false;
  // Someone who already answered may still change their answer on a full form.
  const full = Boolean(form?.isFull && !myAnswers);
  const locked = closed || notPublished || full;

  let body;
  if (error) {
    body = (
      <Result
        status="warning"
        title={error}
        extra={!authUid && <Button type="primary" onClick={() => navigate("/login")}>Sign in</Button>}
      />
    );
  } else if (!form) {
    body = <Loading />;
  } else if (sent) {
    body = (
      <Result
        status="success"
        title="Thanks, your answers were sent!"
        subTitle={form.visibility === "internal" ? "You can come back and change them until the deadline." : undefined}
        extra={
          authUid ? (
            <Button type="primary" onClick={() => navigate("/members/profile")}>Back to My Shifts</Button>
          ) : (
            <Button type="primary" onClick={() => navigate("/")}>Go to the front page</Button>
          )
        }
      />
    );
  } else {
    body = (
      <>
        <Title level={3}>{form.title}</Title>
        {form.description && <Paragraph style={{ whiteSpace: "pre-wrap" }}>{form.description}</Paragraph>}
        <Text type="secondary" style={{ display: "block", marginBottom: 16 }}>
          Deadline: {dayjs(form.deadline).format("DD-MM-YYYY HH:mm")}
        </Text>
        {notPublished && (
          <Alert type="info" showIcon style={{ marginBottom: 16 }} message="Preview: this form isn't published yet, so it can't be answered." />
        )}
        {closed && <Alert type="warning" showIcon style={{ marginBottom: 16 }} message="The deadline has passed." />}
        {full && !closed && (
          <Alert type="warning" showIcon style={{ marginBottom: 16 }} message="This form is full, so it doesn't take more answers." />
        )}
        {myAnswers && !closed && (
          <Alert type="success" showIcon style={{ marginBottom: 16 }} message="You've already answered. Sending again replaces your answers." />
        )}
        <Form<CustomFormAnswers> layout="vertical" initialValues={myAnswers ?? {}} onFinish={onFinish}>
          {form.questions.map((question) => (
            <Form.Item
              key={question.id}
              name={question.id}
              label={question.label}
              rules={[{ required: question.required, message: "Please answer this question." }]}
            >
              {renderField(form.id, question, locked)}
            </Form.Item>
          ))}
          <Button type="primary" htmlType="submit" block loading={submitting} disabled={locked}>
            Send
          </Button>
        </Form>
      </>
    );
  }

  return (
    <Layout style={{ minHeight: "100vh", background: "#f5f5f5" }}>
      <Content style={{ padding: "32px 16px 48px" }}>
        <Row justify="center">
          <Col xs={24} sm={22} md={18} lg={14} xl={12}>
            <Card style={{ borderRadius: 12 }}>{body}</Card>
          </Col>
        </Row>
      </Content>
    </Layout>
  );
}
