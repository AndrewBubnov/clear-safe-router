import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

// Bundler resolution accepts extensionless source imports. Publish explicit
// ESM specifiers in declarations so Node16/NodeNext resolves the same types.
const declarationDir = fileURLToPath(new URL('../dist/types/', import.meta.url));

const fixDirectory = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      fixDirectory(file);
      continue;
    }
    if (!entry.name.endsWith('.d.ts')) continue;
    const source = readFileSync(file, 'utf8');
    let updated = source;
    const { importedFiles } = ts.preProcessFile(source, true);
    for (const { fileName, end } of importedFiles.reverse()) {
      if (!fileName.startsWith('./') && !fileName.startsWith('../')) continue;
      const target = path.resolve(dir, fileName);
      const suffix = existsSync(`${target}.d.ts`) ? '.js'
        : existsSync(path.join(target, 'index.d.ts')) ? '/index.js' : '';
      if (suffix) updated = updated.slice(0, end + 1) + suffix + updated.slice(end + 1);
    }
    if (updated !== source) writeFileSync(file, updated);
  }
};

fixDirectory(declarationDir);
