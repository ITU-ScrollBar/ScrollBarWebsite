import { useCallback, useEffect, useState } from "react";
import { listCustomForms, listCustomFormTemplates } from "../firebase/api/customForms";
import { CustomForm, CustomFormTemplate } from "../types/types-file";

type CustomFormsState = {
  loading: boolean;
  error: string | null;
  forms: CustomForm[];
  templates: CustomFormTemplate[];
};

/** Board view of every form and template. Call reload() after a change. */
const useCustomForms = (): CustomFormsState & { reload: () => Promise<void> } => {
  const [state, setState] = useState<CustomFormsState>({ loading: true, error: null, forms: [], templates: [] });

  const reload = useCallback(async () => {
    try {
      const [forms, templates] = await Promise.all([listCustomForms(), listCustomFormTemplates()]);
      setState({ loading: false, error: null, forms, templates });
    } catch (error) {
      setState((prev) => ({
        ...prev,
        loading: false,
        error: error instanceof Error ? error.message : "Failed to load forms.",
      }));
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { ...state, reload };
};

export default useCustomForms;
