import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { decideChange, loadPlan, type Plan } from "./plan";

/** The plan for a page: loaded each time the page opens, and again after every change made on it. */
export function usePlan() {
    const { t } = useTranslation();
    /** Undefined until it has loaded, null without a plan. */
    const [plan, setPlan] = useState<Plan | null | undefined>(undefined);
    const [failed, setFailed] = useState(false);
    const [message, setMessage] = useState("");
    const [busy, setBusy] = useState(false);

    const load = useCallback(async () => {
        setFailed(false);
        try {
            setPlan(await loadPlan());
        } catch (error) {
            console.error("Error loading plan:", error);
            setFailed(true);
        }
    }, []);
    useFocusEffect(useCallback(() => { load(); }, [load]));

    async function save(action: () => Promise<void>) {
        setBusy(true);
        setMessage("");
        try {
            await action();
            await load();
        } catch (error) {
            console.error("Error saving plan change:", error);
            setMessage(t("app.plan.failed"));
        } finally {
            setBusy(false);
        }
    }
    const decide = (id: string, action: "accept" | "reject" | "undo") => save(() => decideChange(id, action));

    return { plan, failed, message, busy, load, save, decide };
}
