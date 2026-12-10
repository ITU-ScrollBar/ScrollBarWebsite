import { useState } from "react";
import { App as AntdApp, Button, Space, Typography, Upload } from "antd";
import { UploadOutlined } from "@ant-design/icons";
import { uploadCustomFormImage } from "../../../firebase/api/customForms";
import { CUSTOM_FORM_LIMITS } from "../../../types/types-file";

type ImageAnswerInputProps = {
  formId: string;
  questionId: string;
  disabled: boolean;
  // Set by Form.Item: the uploaded file's storage path.
  value?: string;
  onChange?: (path: string) => void;
};

/** Uploads one picture as soon as it is picked and hands its storage path to the form. */
export default function ImageAnswerInput({ formId, questionId, disabled, value, onChange }: ImageAnswerInputProps) {
  const { message } = AntdApp.useApp();
  const [uploading, setUploading] = useState(false);
  const [fileName, setFileName] = useState<string | null>(null);

  const upload = async (file: File) => {
    if (!["image/jpeg", "image/png", "image/webp", "image/gif"].includes(file.type)) {
      message.error("Pick a JPG, PNG, WebP or GIF image.");
      return;
    }
    if (file.size > CUSTOM_FORM_LIMITS.imageMaxBytes) {
      message.error("Images can be at most 5 MB.");
      return;
    }
    setUploading(true);
    try {
      onChange?.(await uploadCustomFormImage(formId, questionId, file));
      setFileName(file.name);
    } catch (error) {
      message.error(error instanceof Error ? error.message : "Uploading the image failed.");
    } finally {
      setUploading(false);
    }
  };

  return (
    <Space wrap>
      <Upload
        accept="image/jpeg,image/png,image/webp,image/gif"
        showUploadList={false}
        disabled={disabled || uploading}
        beforeUpload={(file) => {
          void upload(file);
          return false;
        }}
      >
        <Button icon={<UploadOutlined />} loading={uploading} disabled={disabled}>
          {value ? "Replace image" : "Upload image"}
        </Button>
      </Upload>
      {value && <Typography.Text type="success">{fileName ? `${fileName} uploaded` : "Image uploaded"}</Typography.Text>}
    </Space>
  );
}
