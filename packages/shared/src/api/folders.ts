import { z } from 'zod';
import { Label, Timestamp, wellFormed } from './common.ts';

const CONTROL = /\p{Cc}/u;

/**
 * A folder's name: a `Label` (trimmed, 1 to 100 characters) without `/`, which keeps paths of
 * folders inside folders open for later, and without control characters.
 */
export const FolderName = wellFormed(Label)
  .refine((name) => !name.includes('/'), { message: 'Must not contain /' })
  .refine((name) => !CONTROL.test(name), { message: 'Must not contain control characters' });
export type FolderName = z.infer<typeof FolderName>;

/**
 * What a folder's name is compared by, within its project: trimmed, NFC, lower-cased, so "Design
 * docs" and "design docs" are one folder. Computed here, not with SQL `lower()`, which folds only
 * ASCII on SQLite, so the server and the web app agree.
 */
export function folderKey(name: string): string {
  return name.trim().normalize('NFC').toLowerCase();
}

/** A folder of a project. Folders only group artifacts; they follow the project's access. */
export const Folder = z.object({
  id: z.string(),
  project_id: z.string(),
  name: z.string(),
  /** Artifacts in the folder. */
  artifact_count: z.number().int(),
  created_by: z.string().nullable(),
  created_at: Timestamp,
  updated_at: Timestamp,
});
export type Folder = z.infer<typeof Folder>;

/** Every folder of a project, by name. There is no next page. */
export const FolderList = z.object({ items: z.array(Folder) });
export type FolderList = z.infer<typeof FolderList>;

export const CreateFolderRequest = z.object({ name: FolderName });
export type CreateFolderRequest = z.infer<typeof CreateFolderRequest>;

export const UpdateFolderRequest = z.object({ name: FolderName });
export type UpdateFolderRequest = z.infer<typeof UpdateFolderRequest>;
