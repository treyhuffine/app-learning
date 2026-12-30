/** Where something was learned. `chat` is a conversation with an AI, so its words are shown as an AI's. */
export const KINDS = ["book", "podcast", "article", "video", "chat", "other"] as const;
export type Kind = (typeof KINDS)[number];
