import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Alert, Card, Col, Row, Tag, Typography } from "antd";
import dayjs from "dayjs";
import { OpenCustomForm, listOpenCustomForms } from "../../../../firebase/api/customForms";

const { Title, Text } = Typography;

/** Forms the board has published and that are still open. Renders nothing when there are none. */
export default function OpenCustomForms() {
  const navigate = useNavigate();
  const [forms, setForms] = useState<OpenCustomForm[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listOpenCustomForms()
      .then(setForms)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "Failed to load forms."));
  }, []);

  if (error) return <Alert type="error" showIcon message={error} style={{ marginTop: 24 }} />;
  if (!forms.length) return null;

  return (
    <>
      <Title level={3} style={{ marginTop: 32 }}>
        From the board
      </Title>
      <Row gutter={[16, 16]}>
        {forms.map((form) => (
          <Col xs={24} md={8} key={form.id}>
            <Card hoverable style={{ height: "100%", borderRadius: 12 }} onClick={() => navigate(`/forms/${form.id}`)}>
              <Title level={4} style={{ marginTop: 0 }}>
                {form.title}
              </Title>
              <Text type="secondary" style={{ display: "block" }}>
                Deadline {dayjs(form.deadline).format("DD-MM-YYYY HH:mm")}
              </Text>
              {/* External answers are anonymous, so only internal forms know if you answered. */}
              {form.isFull && !form.answered && <Tag style={{ marginTop: 8 }}>Full</Tag>}
              {form.visibility === "internal" && (
                <Tag color={form.answered ? "green" : "gold"} style={{ marginTop: 8 }}>
                  {form.answered ? "Answered" : "Not answered"}
                </Tag>
              )}
            </Card>
          </Col>
        ))}
      </Row>
    </>
  );
}
