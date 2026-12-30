import { useEffect } from "react";
import { useAction, useAppClient } from "@app-builder/core/react";

/** What each screen showed last, so going back to one shows it at once while it checks for news. Only ever filled in the browser. */
const kept = new Map<string, unknown>();
export function useKept<T>(name: string, input: Record<string, unknown> = {}, options: { enabled?: boolean } = {}) {
  const client = useAppClient();
  const key = [client.viewer?.id, name, JSON.stringify(input)].join("|");
  const result = useAction<T>(name, input, options);
  useEffect(() => { if (result.data !== undefined) kept.set(key, result.data); }, [key, result.data]);
  const data = result.data ?? (options.enabled === false ? undefined : kept.get(key) as T | undefined);
  return { ...result, data, loading: result.loading && data === undefined };
}
export const refreshAll = () => { window.dispatchEvent(new Event("app-data-changed")); };
