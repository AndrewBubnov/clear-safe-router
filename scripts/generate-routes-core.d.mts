export interface GenerateRoutesOptions {
  root: string;
  routesDirectory: string;
  generatedFile: string;
}

export interface GenerateRoutesResult {
  routeCount: number;
}

/**
 * Runs the file-based route generator in-process and writes the generated
 * route tree only when its content changed (idempotent: an unchanged tree
 * leaves the file untouched). Throws an Error prefixed with
 * `[clear-safe-router] <relative path>: …` on invalid route files.
 */
export declare function generateRoutes(options: GenerateRoutesOptions): GenerateRoutesResult;
