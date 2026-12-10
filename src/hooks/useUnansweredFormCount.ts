import { useEffect, useState } from "react";
import { listOpenCustomForms } from "../firebase/api/customForms";

/** Open internal board forms the signed-in tender still has to answer. 0 until loaded or on error. */
export const useUnansweredFormCount = (enabled: boolean): number => {
  const [count, setCount] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    listOpenCustomForms()
      .then((forms) => {
        if (!cancelled) {
          setCount(forms.filter((form) => form.visibility === "internal" && !form.answered && !form.isFull).length);
        }
      })
      // Only a hint in the menu, so a failed load just shows no badge.
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  return count;
};
