import React from "react";
import { ArticleIcon, BookIcon, ChatIcon, OtherIcon, PodcastIcon, VideoIcon } from "./icons";
import type { Kind } from "./schema";

/** How each kind of source is named, and what you do with one. */
export const KIND: Record<Kind, { one: string; many: string; author: string; start: string; Icon: typeof BookIcon; empty: string }> = {
  book: { one: "Book", many: "Books", author: "Author", start: "Start reading", Icon: BookIcon, empty: "Write a note about a book and it’s here from then on." },
  podcast: { one: "Podcast", many: "Podcasts", author: "Show", start: "Take notes", Icon: PodcastIcon, empty: "Write a note about an episode and it’s here from then on." },
  article: { one: "Article", many: "Articles", author: "Author or site", start: "Start reading", Icon: ArticleIcon, empty: "No articles yet." },
  video: { one: "Video", many: "Videos", author: "Channel", start: "Take notes", Icon: VideoIcon, empty: "No videos yet." },
  chat: { one: "AI chat", many: "AI chats", author: "Which AI", start: "Take notes", Icon: ChatIcon, empty: "No AI chats yet." },
  other: { one: "Something else", many: "Other", author: "Who made it", start: "Take notes", Icon: OtherIcon, empty: "Nothing else yet." },
};
export const isKind = (value: unknown): value is Kind => typeof value === "string" && Object.hasOwn(KIND, value);
