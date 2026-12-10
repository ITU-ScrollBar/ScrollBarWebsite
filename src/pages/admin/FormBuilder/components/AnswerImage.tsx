import { useEffect, useState } from "react";
import { Image, Typography } from "antd";
import { fetchCustomFormImage } from "../../../../firebase/api/customForms";

/** An uploaded image answer. It's fetched with the board member's sign-in, since storage isn't public. */
export default function AnswerImage({ formId, path }: { formId: string; path: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let objectUrl: string | null = null;
    let cancelled = false;
    fetchCustomFormImage(formId, path)
      .then((next) => {
        if (cancelled) return URL.revokeObjectURL(next);
        objectUrl = next;
        setUrl(next);
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [formId, path]);

  if (failed) return <Typography.Text type="danger">Couldn't load image</Typography.Text>;
  if (!url) return <Typography.Text type="secondary">Loading...</Typography.Text>;
  return <Image src={url} width={120} alt="Uploaded answer" />;
}
