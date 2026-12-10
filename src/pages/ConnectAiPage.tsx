import React, { useEffect, useState } from "react";
import { Navigate, useLocation, useSearchParams } from "react-router-dom";
import { Alert, Button, Card, Typography, message } from "antd";
import { useAuth } from "../contexts/AuthContext";
import { Loading } from "../components/Loading";
import { approveMcpRequest, getMcpRequest, McpRequestInfo } from "../firebase/api/mcp";
import { Role } from "../types/types-file";

// Consent screen for the admin MCP connector: the AI tool sends the user here to sign in once.
const ConnectAiPage: React.FC = () => {
  const { currentUser, loading } = useAuth();
  const location = useLocation();
  const [params] = useSearchParams();
  const [approving, setApproving] = useState(false);
  const [info, setInfo] = useState<McpRequestInfo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const requestId = params.get("request") ?? "";

  useEffect(() => {
    getMcpRequest(requestId)
      .then(setInfo)
      .catch((error: unknown) => setLoadError(error instanceof Error ? error.message : "Unable to load the sign-in request."));
  }, [requestId]);

  if (loading || (!info && !loadError)) {
    return <Loading />;
  }
  if (!currentUser) {
    return <Navigate to="/login" state={{ from: location.pathname + location.search }} replace />;
  }

  const isBoard = currentUser.roles?.includes(Role.BOARD) ?? false;
  const allowed = currentUser.active && (currentUser.isAdmin || isBoard);

  const approve = async () => {
    setApproving(true);
    try {
      window.location.assign(await approveMcpRequest(requestId));
    } catch (error) {
      message.error(error instanceof Error ? error.message : "Unable to connect the AI tool.");
      setApproving(false);
    }
  };

  return (
    <div style={{ display: "flex", justifyContent: "center", alignItems: "center", minHeight: "80vh", padding: 16 }}>
      <Card title="Connect an AI tool" style={{ width: 420, maxWidth: "100%" }}>
        {loadError || !info ? (
          <Alert type="error" showIcon message={loadError ?? "Unable to load the sign-in request."} />
        ) : allowed ? (
          <>
            <Typography.Paragraph>
              <b>{info.client}</b> wants read-only access to ScrollBar as <b>{currentUser.displayName}</b>: members
              (including emails and phone numbers), events and shifts{isBoard ? ", and form responses" : ""}.
            </Typography.Paragraph>
            <Typography.Paragraph type="secondary">
              After you allow it, you are sent to <b>{info.redirectHost}</b>. Only continue if that is your AI tool.
              You only need to do this once, and you can disconnect it again from the AI tool.
            </Typography.Paragraph>
            <Button type="primary" onClick={approve} loading={approving} block>
              Allow
            </Button>
          </>
        ) : (
          <Alert type="error" showIcon message="Only admins and board members can connect AI tools." />
        )}
      </Card>
    </div>
  );
};

export default ConnectAiPage;
