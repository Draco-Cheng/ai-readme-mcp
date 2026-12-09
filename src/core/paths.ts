import { isAbsolute, join } from 'path';

/**
 * Resolve a path a tool received against projectRoot.
 *
 * A relative path must mean "relative to projectRoot", never "relative to the
 * server's working directory". The two differ whenever the MCP client starts
 * the server somewhere other than the project (a monorepo package, another
 * folder), and then a relative readmePath read, or worse wrote, the wrong file.
 */
export function resolveInProject(projectRoot: string, path: string): string {
  return isAbsolute(path) ? path : join(projectRoot, path);
}
