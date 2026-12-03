import { HttpResponse, http } from 'msw';
import type { ArtifactSummary, Folder, Project, TagCount } from '../api/dto.ts';
import { fx } from './fixtures.ts';
import { FOLDERS_PATH, TAGS_PATH } from './render.tsx';
import { API, server } from './server.ts';

/** Epoch milliseconds `hours` before now. */
export function hoursAgo(hours: number): number {
  return Date.now() - hours * 3_600_000;
}

/**
 * Serves what the sidebar asks for on every signed-in page: the active
 * projects (`projects`, default none), no archived ones, and `recent`.
 */
export function serveSidebar(o: { projects?: Project[]; recent?: ArtifactSummary[] } = {}): void {
  server.use(
    http.get(`${API}/projects`, ({ request }) => {
      const archived = new URL(request.url).searchParams.get('archived') === 'true';
      return HttpResponse.json(fx.page(archived ? [] : (o.projects ?? [])));
    }),
    http.get(`${API}/artifacts/recent`, () => HttpResponse.json(fx.page(o.recent ?? []))),
  );
}

/**
 * Serves `GET /artifacts` from `respond` and records the query string of each
 * request, e.g. `?project_id=prj_1&limit=48`.
 */
export function serveArtifacts(
  respond: (params: URLSearchParams) => Response | Promise<Response>,
): string[] {
  const requests: string[] = [];
  server.use(
    http.get(`${API}/artifacts`, ({ request }) => {
      const url = new URL(request.url);
      requests.push(url.search);
      return respond(url.searchParams);
    }),
  );
  return requests;
}

/**
 * The name of an artifact's card or row link: the artifact's name, then the
 * version, time and signals that the link also shows.
 */
export function artifactLink(name: string): RegExp {
  return new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?: |$)`);
}

/**
 * Serves `GET /projects/:id/folders` from `folders` (by project id; none for
 * any other project), read again on each request so a test can change it.
 */
export function serveFolders(folders: () => Record<string, Folder[]>): void {
  server.use(
    http.get(FOLDERS_PATH, ({ params }) =>
      HttpResponse.json({ items: folders()[String(params.projectId)] ?? [] }),
    ),
  );
}

/**
 * Serves `GET /tags` from `respond`, given the query, and records the query
 * string of each request, e.g. `?project_id=prj_2&folder_id=fld_1`.
 */
export function serveTags(respond: (params: URLSearchParams) => TagCount[]): string[] {
  const requests: string[] = [];
  server.use(
    http.get(TAGS_PATH, ({ request }) => {
      const url = new URL(request.url);
      requests.push(url.search);
      return HttpResponse.json({ items: respond(url.searchParams) });
    }),
  );
  return requests;
}

/** Tag counts, from `[tag, count]` pairs. */
export function tagCounts(...pairs: [string, number][]): TagCount[] {
  return pairs.map(([tag, artifact_count]) => ({ tag, artifact_count }));
}
