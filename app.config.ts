import type { AppConfig } from "@app-builder/core";
export const appConfig: AppConfig = {
  id: "learning",
  name: "Learning",
  description: "What you've learned from books, podcasts, articles and your own thinking.",
  port: 4765,
  instructions: "This is where the person keeps what they learn. A note holds their own words in `mine` and the source's words, copied exactly, in `theirs`. Never put your own words or a summary in either as if they were the person's or the source's: to keep something an AI said, save it with a source of kind \"chat\" and the AI's words in `theirs`. Look for an existing source with list_sources before adding one. Answer questions about what they've learned from their notes, and say when the notes don't cover it.",
};
