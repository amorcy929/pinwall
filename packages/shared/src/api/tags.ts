import { z } from 'zod';

/** An artifact carries at most this many tags. */
export const TAGS_MAX = 20;
/** The longest tag, in characters (code points), as stored. */
export const TAG_MAX_CHARS = 40;
/** `GET /tags` lists at most this many tags, the most used first. */
export const TAG_LIST_MAX = 100;

/** Whitespace and control characters; a run of them inside a tag becomes one space. */
const BLANKS = /[\s\p{Cc}]+/gu;

/**
 * A tag as it is stored: blanks and control characters inside it collapsed to one space,
 * trimmed, lower case, NFC. Here, not only in the server, so the web app shows a tag being
 * typed as it will be kept. The result may be empty or longer than `TAG_MAX_CHARS`
 * (`tagLength`): the caller refuses those.
 */
export function normalizeTag(raw: string): string {
  return raw.replace(BLANKS, ' ').trim().toLowerCase().normalize('NFC');
}

/** A tag's length in characters (code points), as `TAG_MAX_CHARS` counts it. */
export function tagLength(tag: string): number {
  let count = 0;
  for (const _ of tag) count += 1;
  return count;
}

/** Tags in the order the API gives them: by UTF-16 code unit, whatever the database's collation. */
export function compareTags(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** A tag, with how many of the artifacts asked about carry it. */
export const TagCount = z.object({
  tag: z.string(),
  artifact_count: z.number().int(),
});
export type TagCount = z.infer<typeof TagCount>;

/**
 * The tags of the artifacts a list shows, the most used first, then by tag; at most
 * `TAG_LIST_MAX`. There is no next page.
 */
export const TagList = z.object({ items: z.array(TagCount) });
export type TagList = z.infer<typeof TagList>;
