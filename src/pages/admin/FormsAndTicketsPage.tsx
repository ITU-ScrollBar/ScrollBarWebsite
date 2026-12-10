import { FormOutlined, InboxOutlined, ToolOutlined } from "@ant-design/icons";
import { Card, Col, Layout, Row, Typography } from "antd";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../../contexts/AuthContext";
import { Role } from "../../types/types-file";

const { Content } = Layout;
const { Title, Text } = Typography;

// Each card mirrors the role guard on its route in App.tsx, so nobody sees a page they can't open.
const choices = [
  {
    path: "/admin/dashboard",
    icon: <ToolOutlined />,
    title: "Tickets",
    description: "Issues and ideas reported by members, on the ticket board.",
    roles: [Role.BOARD, Role.DEVELOPER],
  },
  {
    path: "/admin/forms",
    icon: <InboxOutlined />,
    title: "Form responses",
    description: "Equipment booking requests and anonymous feedback.",
    roles: [Role.BOARD],
  },
  {
    path: "/admin/formbuilder",
    icon: <FormOutlined />,
    title: "Form builder",
    description: "Build internal or external forms, schedule them and read the answers.",
    roles: [Role.BOARD],
  },
];

/** Admin hub for tickets and forms, shown as one item in the admin menu. */
export default function FormsAndTicketsPage() {
  const { currentUser } = useAuth();
  const navigate = useNavigate();
  const visible = choices.filter((choice) => choice.roles.some((role) => currentUser?.roles?.includes(role)));

  return (
    <Layout style={{ minHeight: "100vh", background: "#f5f5f5" }}>
      <Content style={{ padding: "32px 16px 48px" }}>
        <Row justify="center">
          <Col xs={24} lg={20} xl={18}>
            <Title level={2} style={{ marginBottom: 4 }}>
              Forms & Tickets
            </Title>
            <Text type="secondary" style={{ display: "block", marginBottom: 24 }}>
              Everything members send in, and the forms the board sends out.
            </Text>
            <Row gutter={[16, 16]}>
              {visible.map((choice) => (
                <Col xs={24} md={8} key={choice.path}>
                  <Card
                    hoverable
                    style={{ height: "100%", borderRadius: 12 }}
                    styles={{ body: { display: "flex", flexDirection: "column", gap: 10 } }}
                    onClick={() => navigate(choice.path)}
                  >
                    <div style={{ fontSize: 32, color: "#202020" }}>{choice.icon}</div>
                    <Title level={4} style={{ margin: 0 }}>
                      {choice.title}
                    </Title>
                    <Text type="secondary">{choice.description}</Text>
                  </Card>
                </Col>
              ))}
            </Row>
          </Col>
        </Row>
      </Content>
    </Layout>
  );
}
