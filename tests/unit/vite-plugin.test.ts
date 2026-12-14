// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import clearSafeRouterDefault, { clearSafeRouter } from '../../src/vite-plugin/index';

type PluginHooks = {
  configResolved: (config: { root: string }) => void;
  buildStart: () => Promise<void>;
  configureServer: (server: unknown) => void;
  handleHotUpdate: (context: unknown) => Promise<unknown>;
};

const routeFile = (id: string) =>
  `export const Route = createFileRoute('${id}')({ component: () => null });\n`;

let rootDir: string;
let routesDir: string;
let generatedFile: string;

const writeRoute = (name: string, id: string) => {
  const file = path.join(routesDir, name);
  fs.writeFileSync(file, routeFile(id));
  return file;
};

const readGenerated = () => fs.readFileSync(generatedFile, 'utf8');

const makePlugin = () =>
  clearSafeRouter({
    routesDirectory: 'src/routes',
    generatedFile: 'src/routeTree.gen.ts',
  }) as unknown as PluginHooks;

const makeServer = (generatedModule: unknown = undefined) => {
  const handlers: Record<string, (file: string) => void> = {};
  const server = {
    watcher: {
      add: vi.fn(),
      on: vi.fn((event: string, handler: (file: string) => void) => {
        handlers[event] = handler;
      }),
    },
    ws: { send: vi.fn() },
    config: { logger: { error: vi.fn() } },
    moduleGraph: { getModuleById: vi.fn(() => generatedModule) },
  };
  return { server, handlers };
};

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

beforeEach(() => {
  process.env.CLEAR_ROUTER_NO_HINTS = '1';
  rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'csr-vite-plugin-'));
  routesDir = path.join(rootDir, 'src', 'routes');
  generatedFile = path.join(rootDir, 'src', 'routeTree.gen.ts');
  fs.mkdirSync(routesDir, { recursive: true });
  writeRoute('__root.tsx', '__root__');
  writeRoute('index.tsx', '/');
  writeRoute('about.tsx', '/about');
});

afterEach(() => {
  delete process.env.CLEAR_ROUTER_NO_HINTS;
  vi.restoreAllMocks();
  fs.rmSync(rootDir, { recursive: true, force: true });
});

describe('clearSafeRouter vite plugin', () => {
  it('also exposes the plugin factory as the default export', () => {
    // Vite plugin conventions (and many configs/templates) use a default
    // import; a named-only export breaks those configs at startup.
    expect(clearSafeRouterDefault).toBe(clearSafeRouter);
  });

  it('does not print the skill hint on buildStart when CI is set', async () => {
    delete process.env.CLEAR_ROUTER_NO_HINTS;
    process.env.CI = 'true';
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const plugin = makePlugin();
      plugin.configResolved({ root: rootDir });
      await plugin.buildStart();
      expect(log.mock.calls.flat().join(' ')).not.toContain('skill install');
    } finally {
      delete process.env.CI;
      process.env.CLEAR_ROUTER_NO_HINTS = '1';
      log.mockRestore();
    }
  });

  it('generates the route tree on buildStart', async () => {
    const plugin = makePlugin();
    plugin.configResolved({ root: rootDir });
    await plugin.buildStart();
    const generated = readGenerated();
    expect(generated).toContain('"/about"');
    expect(generated).toContain('routeTree');
  });

  it('throws on buildStart when the routes directory is invalid and no server is attached', async () => {
    fs.rmSync(path.join(routesDir, '__root.tsx'));
    const plugin = makePlugin();
    plugin.configResolved({ root: rootDir });
    await expect(plugin.buildStart()).rejects.toThrow(/__root/);
  });

  it('watches the routes directory for structural events', async () => {
    const plugin = makePlugin();
    plugin.configResolved({ root: rootDir });
    const { server, handlers } = makeServer();
    plugin.configureServer(server);

    expect(server.watcher.add).toHaveBeenCalledWith(routesDir);
    expect(Object.keys(handlers).sort()).toEqual(['add', 'addDir', 'unlink', 'unlinkDir']);
  });

  it('full-reloads when a watcher add changes the generated tree', async () => {
    const plugin = makePlugin();
    plugin.configResolved({ root: rootDir });
    await plugin.buildStart();
    const { server, handlers } = makeServer();
    plugin.configureServer(server);

    const added = writeRoute('fresh.tsx', '/fresh');
    handlers.add(added);
    await vi.waitFor(() => expect(readGenerated()).toContain('"/fresh"'));
    expect(server.ws.send).toHaveBeenCalledWith({ type: 'full-reload' });
  });

  it('does not reload when a watcher event leaves the tree unchanged', async () => {
    const plugin = makePlugin();
    plugin.configResolved({ root: rootDir });
    await plugin.buildStart();
    const { server, handlers } = makeServer();
    plugin.configureServer(server);

    handlers.add(path.join(routesDir, 'about.tsx'));
    await sleep(150);
    expect(server.ws.send).not.toHaveBeenCalled();
  });

  it('logs generator errors in dev instead of reloading or throwing', async () => {
    const plugin = makePlugin();
    plugin.configResolved({ root: rootDir });
    await plugin.buildStart();
    const { server, handlers } = makeServer();
    plugin.configureServer(server);

    fs.rmSync(path.join(routesDir, '__root.tsx'));
    handlers.add(path.join(routesDir, 'about.tsx'));
    await vi.waitFor(() => expect(server.config.logger.error).toHaveBeenCalled());
    expect(String(server.config.logger.error.mock.calls[0][0])).toContain('__root');
    expect(server.ws.send).not.toHaveBeenCalled();
  });

  it('returns undefined for a content-only edit so default HMR applies', async () => {
    const plugin = makePlugin();
    plugin.configResolved({ root: rootDir });
    await plugin.buildStart();
    const { server } = makeServer();
    plugin.configureServer(server);

    const indexFile = path.join(routesDir, 'index.tsx');
    fs.appendFileSync(indexFile, '// a comment that does not change the tree\n');
    const result = await plugin.handleHotUpdate({ file: indexFile, server });
    expect(result).toBeUndefined();
    expect(readGenerated()).toContain('"/about"');
  });

  it('returns the generated module for a tree-changing hot update when it is in the graph', async () => {
    const plugin = makePlugin();
    plugin.configResolved({ root: rootDir });
    await plugin.buildStart();
    const generatedModule = { id: 'routeTree' };
    const { server } = makeServer(generatedModule);
    plugin.configureServer(server);

    const fresh = writeRoute('hot.tsx', '/hot');
    const result = await plugin.handleHotUpdate({ file: fresh, server });
    expect(result).toEqual([generatedModule]);
    expect(server.moduleGraph.getModuleById).toHaveBeenCalledWith(generatedFile);
    expect(readGenerated()).toContain('"/hot"');
    expect(server.ws.send).not.toHaveBeenCalled();
  });

  it('full-reloads for a tree-changing hot update when the generated module is not in the graph', async () => {
    const plugin = makePlugin();
    plugin.configResolved({ root: rootDir });
    await plugin.buildStart();
    const { server } = makeServer(undefined);
    plugin.configureServer(server);

    const fresh = writeRoute('cold.tsx', '/cold');
    const result = await plugin.handleHotUpdate({ file: fresh, server });
    expect(result).toEqual([]);
    expect(server.ws.send).toHaveBeenCalledWith({ type: 'full-reload' });
    expect(readGenerated()).toContain('"/cold"');
  });

  it('ignores hot updates outside the routes directory', async () => {
    const plugin = makePlugin();
    plugin.configResolved({ root: rootDir });
    await plugin.buildStart();
    const { server } = makeServer();
    plugin.configureServer(server);

    const outside = path.join(rootDir, 'src', 'other.tsx');
    fs.writeFileSync(outside, routeFile('/other'));
    const result = await plugin.handleHotUpdate({ file: outside, server });
    expect(result).toBeUndefined();
    expect(readGenerated()).not.toContain('"/other"');
  });
});
