import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Doc-structure regression (mirrors a CRR incident): an editing accident
 * collapsed a README table into one long line and nobody noticed — agents
 * parse it fine, humans see soup. These checks keep every markdown table in
 * the shipped docs structurally a table: pure separator row in place, every
 * row matching the header's column count, blank line before the block. */

const docFiles = (): string[] => {
  const files = ['README.md', 'llms.txt'];
  const skill = 'skills/getting-started';
  if (existsSync(skill)) {
    files.push(join(skill, 'SKILL.md'));
    const refs = join(skill, 'references');
    if (existsSync(refs))
      for (const entry of readdirSync(refs)) if (entry.endsWith('.md')) files.push(join(refs, entry));
  }
  return files;
};

type Table = { file: string; line: number; rows: string[] };

/** Consecutive lines starting with `|` form a table block. */
const collectTables = (file: string): Table[] => {
  const lines = readFileSync(file, 'utf8').split('\n');
  const tables: Table[] = [];
  let block: string[] = [];
  let blockLine = 0;
  const flush = () => { if (block.length) { tables.push({ file, line: blockLine, rows: block }); block = []; } };
  lines.forEach((line, index) => {
    if (line.trimStart().startsWith('|')) {
      if (!block.length) blockLine = index + 1;
      block.push(line);
    } else flush();
  });
  flush();
  return tables;
};

/** Cells of a row: escaped pipes (`\|`) are cell content, not boundaries. */
const cells = (row: string): string[] =>
  row.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/);

const isSeparatorRow = (row: string): boolean =>
  cells(row).length > 0 && cells(row).every(cell => /^:?-{3,}:?$/.test(cell.trim()));

describe('markdown tables in shipped docs', () => {
  it('never collapses a table into a single line (separator fragments mixed with text)', () => {
    for (const file of docFiles()) {
      for (const [index, line] of readFileSync(file, 'utf8').split('\n').entries()) {
        if (!line.includes('|---') && !line.includes('---|')) continue;
        // A separator fragment on a line that also carries words = the
        // collapsed-table accident (a whole table joined into one line).
        const residue = line.replace(/\|/g, '').replace(/[:\-\s]/g, '');
        expect(residue, `collapsed table in ${file}:${index + 1}`).toBe('');
      }
    }
  });

  it('every multi-row table has a separator row in position 2 with matching column counts', () => {
    for (const file of docFiles()) {
      for (const table of collectTables(file)) {
        const where = `${file}:${table.line}`;
        if (table.rows.length < 2) continue; // a lone pipe-line is not a table
        expect(isSeparatorRow(table.rows[1]!), `${where}: second row must be the |---| separator`).toBe(true);
        const headerCount = cells(table.rows[0]!).length;
        table.rows.forEach((row, offset) => {
          expect(cells(row).length, `${where} row ${offset + 1}: column count must match the header (${headerCount})`).toBe(headerCount);
        });
      }
    }
  });

  it('every table block starts after a blank line (or at file start)', () => {
    for (const file of docFiles()) {
      const lines = readFileSync(file, 'utf8').split('\n');
      for (const table of collectTables(file)) {
        if (table.line === 1) continue;
        const before = lines[table.line - 2] ?? '';
        expect(before.trim(), `${file}:${table.line}: table must be preceded by a blank line, got: ${before.slice(0, 50)}`).toBe('');
      }
    }
  });
});
