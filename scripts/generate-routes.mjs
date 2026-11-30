// CLI wrapper around scripts/generate-routes-core.mjs: keeps the historical
// `node …/generate-routes.mjs` invocation working (the vite plugin's spawn
// contract) and resolves the root like the bin CLI does — CLEAR_ROUTER_ROOT
// wins, then the process cwd, so a consumer's `--routes src/routes` resolves
// against THEIR project rather than this package.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateRoutes } from './generate-routes-core.mjs';

const root = path.resolve(process.env.CLEAR_ROUTER_ROOT ?? process.cwd());
const args = process.argv.slice(2);
const argValue = name => {
  const index = args.indexOf(name);
  return index >= 0 ? path.resolve(root, args[index + 1]) : undefined;
};
const routesDirectory = path.relative(root, argValue('--routes') ?? path.join(root, process.env.CLEAR_ROUTER_ROUTES ?? 'src/routes'));
const generatedFile = path.relative(root, argValue('--out') ?? path.join(root, process.env.CLEAR_ROUTER_OUTPUT ?? 'src/routeTree.gen.ts'));

const { routeCount } = generateRoutes({ root, routesDirectory, generatedFile });
console.log(`[clear-safe-router] generated ${routeCount} routes -> ${path.relative(root, path.resolve(root, generatedFile))}`);
