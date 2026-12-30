import { useSyncExternalStore } from "react";

const none = () => () => {};
/** Whether this is the person's own screen yet. The server doesn't know their time zone, so dates wait for it. */
export const useHere = () => useSyncExternalStore(none, () => true, () => false);

const midnight = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
const daysAgo = (at: Date, now: Date) => Math.round((midnight(now) - midnight(at)) / 86_400_000);
/** The day something was written, the way a person would say it. */
export function dayOf(iso: string, now = new Date()) {
  const at = new Date(iso), days = daysAgo(at, now);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return at.toLocaleDateString("en-US", { weekday: "long" });
  if (at.getFullYear() === now.getFullYear() || days < 60) return at.toLocaleDateString("en-US", { month: "long", day: "numeric" });
  return at.toLocaleDateString("en-US", { month: "long", year: "numeric" });
}
/** The same inside a sentence: "last yesterday" reads wrong with a capital, a month doesn't. */
export const inSentence = (day: string) => day === "Today" || day === "Yesterday" ? day.toLowerCase() : day;
export const count = (number: number, what: string) => `${number.toLocaleString("en-US")} ${what}${number === 1 ? "" : "s"}`;
