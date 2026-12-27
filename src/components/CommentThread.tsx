import { useState } from "react";
import { App as AntdApp, Button, Empty, Input, List, Popconfirm, Space, Typography } from "antd";
import { DeleteOutlined } from "@ant-design/icons";
import { UserAvatar } from "./UserAvatar";
import { useAuth } from "../contexts/AuthContext";
import { AGENT_AUTHOR, FormComment } from "../types/types-file";
import { formatFormDateTime } from "../utils/formResponses";
import { TenderLookup, tenderName } from "../utils/tenderLookup";

const { TextArea } = Input;
const { Text } = Typography;

type CommentThreadProps = {
  comments: FormComment[];
  tenders: TenderLookup;
  placeholder?: string;
  onAddComment: (body: string) => Promise<void>;
  onDeleteComment: (commentId: string) => Promise<void>;
};

// Shows web addresses as links. Everything else stays plain text.
const withLinks = (text: string) =>
  text.split(/(https?:\/\/\S*[^\s.,;:!?)])/).map((part, index) =>
    index % 2 ? (
      <Typography.Link key={index} href={part} target="_blank" rel="noreferrer">
        {part}
      </Typography.Link>
    ) : (
      part
    )
  );

/** Discussion thread shared by tickets, lending requests and anonymous feedback. */
export default function CommentThread({
  comments,
  tenders,
  placeholder = "Write a comment for the rest of the board",
  onAddComment,
  onDeleteComment,
}: CommentThreadProps) {
  const { message } = AntdApp.useApp();
  const { currentUser } = useAuth();
  const [draft, setDraft] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const submitComment = async () => {
    const body = draft.trim();
    if (!body) {
      return;
    }

    setSubmitting(true);
    try {
      await onAddComment(body);
      setDraft("");
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : "Failed to add comment.";
      message.error(errorMessage);
    } finally {
      setSubmitting(false);
    }
  };

  const deleteComment = async (commentId: string) => {
    setDeletingId(commentId);
    try {
      await onDeleteComment(commentId);
      message.success("Comment deleted.");
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : "Failed to delete comment.";
      message.error(errorMessage);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div>
      <Text strong>Comments ({comments.length})</Text>
      {comments.length === 0 ? (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description="No comments yet"
          style={{ margin: "12px 0" }}
        />
      ) : (
        <List
          dataSource={comments}
          style={{ marginTop: 8 }}
          renderItem={(comment) => {
            const author = tenders.resolve(comment.authorUid);
            const isOwnComment = Boolean(
              comment.authorUid && comment.authorUid === currentUser?.uid
            );

            return (
              <List.Item
                key={comment.id}
                actions={
                  isOwnComment
                    ? [
                      <Popconfirm
                        key="delete"
                        title="Delete this comment?"
                        okText="Delete"
                        cancelText="Cancel"
                        okButtonProps={{ danger: true }}
                        onConfirm={() => {
                          void deleteComment(comment.id);
                        }}
                      >
                        <Button
                          type="text"
                          danger
                          icon={<DeleteOutlined />}
                          loading={deletingId === comment.id}
                          aria-label="Delete comment"
                        />
                      </Popconfirm>,
                    ]
                    : undefined
                }
              >
                <List.Item.Meta
                  avatar={author ? <UserAvatar user={author} size={32} /> : undefined}
                  title={
                    <Space size={8} wrap>
                      <Text strong>
                        {comment.authorUid === AGENT_AUTHOR
                          ? "AI agent"
                          : tenderName(tenders, comment.authorUid)}
                      </Text>
                      <Text type="secondary">{formatFormDateTime(comment.createdAt)}</Text>
                    </Space>
                  }
                  description={
                    <span style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", color: "rgba(0, 0, 0, 0.88)" }}>
                      {withLinks(comment.body)}
                    </span>
                  }
                />
              </List.Item>
            );
          }}
        />
      )}

      <TextArea
        rows={3}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        placeholder={placeholder}
        maxLength={1500}
        showCount
        style={{ marginTop: 12 }}
      />
      <Button
        type="primary"
        style={{ marginTop: 8 }}
        loading={submitting}
        disabled={!draft.trim()}
        onClick={() => {
          void submitComment();
        }}
      >
        Add comment
      </Button>
    </div>
  );
}
