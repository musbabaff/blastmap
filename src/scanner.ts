import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { ArchLayer, DependencyEdge, FileNode, LanguageId } from './types.js';

const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'dist-test',
  'build',
  'out',
  '.next',
  '.nuxt',
  '.svelte-kit',
  'coverage',
  'vendor',
  'target',
  '__pycache__',
  '.venv',
  'venv',
  '.turbo',
  '.cache',
]);

const EXT_TO_LANG: Record<string, LanguageId> = {
  '.ts': 'typescript',
  '.tsx': 'typescript',
  '.mts': 'typescript',
  '.cts': 'typescript',
  '.js': 'javascript',
  '.jsx': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.py': 'python',
  '.go': 'go',
  '.rs': 'rust',
  '.java': 'java',
  '.kt': 'kotlin',
};

const JS_TS_EXTENSIONS = ['.ts', '.tsx', '.mts', '.js', '.jsx', '.mjs', '.cjs'];

export function toPosix(p: string): string {
  return p.split(path.sep).join('/');
}

export function classifyLayer(relPath: string): ArchLayer {
  const lower = relPath.toLowerCase();
  const base = path.posix.basename(lower);
  if (
    lower.includes('/test/') ||
    lower.includes('/tests/') ||
    lower.includes('/__tests__/') ||
    lower.startsWith('test/') ||
    lower.startsWith('tests/') ||
    /\.(test|spec)\.[a-z0-9]+$/.test(base) ||
    /_test\.(go|py|rs)$/.test(base) ||
    /^test_.*\.py$/.test(base)
  ) {
    return 'test';
  }
  if (
    lower.includes('/routes/') ||
    lower.includes('/api/') ||
    lower.includes('/pages/') ||
    lower.includes('/controllers/') ||
    lower.includes('/handlers/') ||
    /route|handler|controller|endpoint/.test(base)
  ) {
    return 'route';
  }
  if (
    lower.includes('/components/') ||
    lower.includes('/views/') ||
    lower.includes('/ui/') ||
    lower.endsWith('.tsx') ||
    lower.endsWith('.jsx') ||
    /(^|\/)ui\.[a-z]+$/.test(lower)
  ) {
    return 'ui';
  }
  if (
    lower.includes('/db/') ||
    lower.includes('/database/') ||
    lower.includes('/models/') ||
    lower.includes('/schema/') ||
    lower.includes('/store/') ||
    /schema|model|store|repo|db|prisma|drizzle|sql|storage/.test(base)
  ) {
    return 'data';
  }
  if (
    lower.includes('/config/') ||
    /config|env|settings|constants|types/.test(base)
  ) {
    return 'config';
  }
  if (
    /^(cli|main|index|app|server|bin|mod|lib)\.[a-z0-9]+$/.test(base) ||
    lower.startsWith('bin/')
  ) {
    return 'entry';
  }
  return 'core';
}

function stripComments(source: string, lang: LanguageId): string {
  if (lang === 'python') {
    return source.replace(/#[^\n]*/g, '');
  }
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:\\])\/\/[^\n]*/g, '$1');
}

function isJvm(lang: LanguageId): boolean {
  return lang === 'java' || lang === 'kotlin';
}

function jvmDeclarations(clean: string, lang: LanguageId): string[] {
  // This is a source scanner, not a compiler. Keep the index to ordinary
  // unindented declarations, with no guess at nested or quoted identifiers.
  const declarations = lang === 'java'
    ? /^(?:(?:public|protected|private|abstract|final|sealed|non-sealed|strictfp) +)*(?:class|interface|enum|record|@interface) +([\w$]+)/gm
    : /^(?:(?:public|internal|private|protected|actual|expect|abstract|open|sealed|data|enum|annotation|value|final|inline|suspend|const|tailrec|operator|infix|external) +)*(?:class|interface|object|typealias|fun|val|var) +([\w$]+)(?=\s|[<(:;=]|$)/gm;
  return [...clean.matchAll(declarations)].map((match) => match[1]);
}

function indexJvmFile(index: Map<string, string | null>, source: string, lang: LanguageId, file: string): void {
  const clean = stripComments(source, lang);
  const pkg = clean.match(/^[ \t]*package[ \t]+([\w$]+(?:\.[\w$]+)*)[ \t]*(?:;|$)/m)?.[1];
  if (!pkg) return;
  for (const name of jvmDeclarations(clean, lang)) {
    const key = `${pkg}.${name}`;
    // Build systems can define the same class in multiple source sets.
    // Do not attach a dependency to an arbitrary file in that case.
    if (!index.has(key)) index.set(key, file);
    else if (index.get(key) !== file) index.set(key, null);
  }
}

function extractExports(source: string, lang: LanguageId): string[] {
  const found = new Set<string>();
  const clean = stripComments(source, lang);
  if (lang === 'typescript' || lang === 'javascript') {
    for (const m of clean.matchAll(/\bexport\s+(?:async\s+)?(?:function|class|const|let|var|type|interface|enum)\s+([A-Za-z_$][\w$]*)/g)) {
      found.add(m[1]);
    }
    if (/\bexport\s+default\b/.test(clean)) found.add('default');
  } else if (lang === 'python') {
    for (const m of clean.matchAll(/^(?:def|class)\s+([A-Za-z][A-Za-z0-9_]*)/gm)) {
      if (!m[1].startsWith('_')) found.add(m[1]);
    }
  } else if (lang === 'go') {
    for (const m of clean.matchAll(/^(?:func|type)\s+(?:\([^)]+\)\s+)?([A-Z][A-Za-z0-9_]*)/gm)) {
      found.add(m[1]);
    }
  } else if (lang === 'rust') {
    for (const m of clean.matchAll(/\bpub\s+(?:async\s+)?(?:fn|struct|enum|trait|type|const)\s+([A-Za-z_][A-Za-z0-9_]*)/g)) {
      found.add(m[1]);
    }
  } else if (isJvm(lang)) {
    const nonPublic = lang === 'java'
      ? /^(?!public[ \t])[^\n]*/gm
      : /^(?:private|internal|protected)[ \t]+[^\n]*/gm;
    for (const name of jvmDeclarations(clean.replace(nonPublic, ''), lang)) found.add(name);
  }
  return [...found].slice(0, 12);
}

interface RawImport {
  specifier: string;
  kind: DependencyEdge['kind'];
}

function extractRawImports(source: string, lang: LanguageId): RawImport[] {
  const clean = stripComments(source, lang);
  const out: RawImport[] = [];

  if (lang === 'typescript' || lang === 'javascript') {
    for (const m of clean.matchAll(/\bimport\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g)) {
      out.push({ specifier: m[1], kind: 'static' });
    }
    for (const m of clean.matchAll(/\bexport\s+(?:type\s+)?(?:\*|\{[\s\S]*?\})\s+from\s+['"]([^'"]+)['"]/g)) {
      out.push({ specifier: m[1], kind: 'reexport' });
    }
    for (const m of clean.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)) {
      out.push({ specifier: m[1], kind: 'dynamic' });
    }
    for (const m of clean.matchAll(/\brequire\(\s*['"]([^'"]+)['"]\s*\)/g)) {
      out.push({ specifier: m[1], kind: 'static' });
    }
  } else if (lang === 'python') {
    for (const m of clean.matchAll(/^\s*from\s+(\.+[A-Za-z0-9_.]*|[A-Za-z0-9_.]+)\s+import\b/gm)) {
      out.push({ specifier: m[1], kind: 'static' });
    }
    for (const m of clean.matchAll(/^\s*import\s+([A-Za-z0-9_.]+)/gm)) {
      out.push({ specifier: m[1], kind: 'static' });
    }
  } else if (lang === 'go') {
    for (const m of clean.matchAll(/"([^"\n]+)"/g)) {
      if (m[1].includes('/')) out.push({ specifier: m[1], kind: 'static' });
    }
  } else if (lang === 'rust') {
    for (const m of clean.matchAll(/\buse\s+(?:crate|super)::([A-Za-z0-9_:]+)/g)) {
      out.push({ specifier: m[1], kind: 'static' });
    }
    for (const m of clean.matchAll(/^\s*(?:pub\s+)?mod\s+([A-Za-z0-9_]+)\s*;/gm)) {
      out.push({ specifier: `./${m[1]}`, kind: 'static' });
    }
  }

  if (isJvm(lang)) {
    for (const match of clean.matchAll(/^[ \t]*import[ \t]+(?:(static)[ \t]+)?([\w$]+(?:\.[\w$]+)*(?:\.\*)?)(?:[ \t]+as[ \t]+[\w$]+)?[ \t]*(?:;|$)/gm)) {
      const [, staticKeyword, specifier] = match;
      // A package wildcard cannot identify a specific dependency. A Java
      // static wildcard, however, explicitly names its declaring type.
      if (specifier.endsWith('.*') && !staticKeyword) continue;
      out.push({ specifier: specifier.replace(/\.\*$/, ''), kind: 'static' });
    }
  }

  return out;
}

interface ImportPaths {
  directory: string;
  hasBaseUrl: boolean;
  paths: Array<[string, string[]]>;
}

function readImportPaths(dir: string, root: string): ImportPaths | undefined {
  try {
    const source = fs.readFileSync(path.join(dir, 'tsconfig.json'), 'utf8');
    // Match quoted strings first so comment markers and commas in paths stay intact.
    const json = source.trimStart()
      .replace(/"(?:\\.|[^"\\])*"|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g,
        (token) => token.startsWith('/') ? ' ' : token)
      .replace(/"(?:\\.|[^"\\])*"|,(?=\s*[}\]])/g, (token) => token === ',' ? '' : token);
    const options = JSON.parse(json)?.compilerOptions;
    if (!options) return undefined;
    const baseUrl = typeof options.baseUrl === 'string' ? options.baseUrl : undefined;
    const directory = toPosix(path.relative(root, path.resolve(dir, baseUrl ?? '.')));
    const paths = Object.entries(options.paths ?? {})
      .filter((entry): entry is [string, string[]] =>
        Array.isArray(entry[1]) && entry[1].every((target) => typeof target === 'string'));
    // Exact aliases win, then the wildcard with the longest matching prefix.
    const priority = (pattern: string) => pattern.includes('*') ? pattern.indexOf('*') : Infinity;
    paths.sort(([a], [b]) => priority(b) - priority(a));
    return { directory, hasBaseUrl: baseUrl !== undefined, paths };
  } catch {
    return undefined;
  }
}

function* jsImportTargets(
  fromDir: string,
  specifier: string,
  config?: ImportPaths,
): Iterable<string> {
  if (specifier.startsWith('.')) {
    yield path.posix.join(fromDir, specifier);
    return;
  }
  if (!config || path.posix.isAbsolute(specifier)) return;
  for (const [pattern, targets] of config.paths) {
    const [prefix, suffix, extra] = pattern.split('*');
    if (extra !== undefined) continue;
    let capture = '';
    if (suffix === undefined) {
      if (pattern !== specifier) continue;
    } else {
      if (
        !specifier.startsWith(prefix) || !specifier.endsWith(suffix) ||
        specifier.length < prefix.length + suffix.length
      ) continue;
      capture = specifier.slice(prefix.length, specifier.length - suffix.length);
    }
    for (const target of targets) {
      yield path.posix.join(config.directory, target.replace('*', () => capture));
    }
    break;
  }
  if (config.hasBaseUrl) yield path.posix.join(config.directory, specifier);
}

function resolveImport(
  fromId: string,
  lang: LanguageId,
  specifier: string,
  allFileSet: Set<string>,
  config: ImportPaths | undefined,
  jvmIndex: Map<string, string | null>,
): string | null {
  const fromDir = path.posix.dirname(fromId);

  if (lang === 'typescript' || lang === 'javascript') {
    for (const rawTarget of jsImportTargets(fromDir, specifier, config)) {
      // Exact match
      if (allFileSet.has(rawTarget)) return rawTarget;

      // TypeScript ESM convention: import './foo.js' -> resolves to './foo.ts' / './foo.tsx'
      const strippedJs = rawTarget.replace(/\.(m|c)?jsx?$/, '');
      const candidates = [
        ...JS_TS_EXTENSIONS.map((ext) => `${strippedJs}${ext}`),
        ...JS_TS_EXTENSIONS.map((ext) => `${rawTarget}${ext}`),
        ...JS_TS_EXTENSIONS.map((ext) => `${rawTarget}/index${ext}`),
        ...JS_TS_EXTENSIONS.map((ext) => `${strippedJs}/index${ext}`),
      ];
      for (const c of candidates) {
        if (allFileSet.has(c)) return c;
      }
    }
    return null;
  }

  if (isJvm(lang)) {
    // Try the full qualified name first, then the declaring type for
    // imports of members or nested types.
    for (let name = specifier; name.includes('.'); name = name.slice(0, name.lastIndexOf('.'))) {
      if (jvmIndex.has(name)) return jvmIndex.get(name) ?? null;
    }
    return null;
  }

  if (lang === 'python') {
    let baseDir = '';
    let modPart = specifier;
    if (specifier.startsWith('.')) {
      const dots = specifier.match(/^\.+/)?.[0].length ?? 1;
      modPart = specifier.slice(dots);
      baseDir = fromDir;
      for (let i = 1; i < dots; i++) {
        baseDir = path.posix.dirname(baseDir);
      }
      if (baseDir === '.') baseDir = '';
    }
    const relMod = modPart.replaceAll('.', '/');
    const prefix = baseDir ? `${baseDir}/${relMod}` : relMod;
    const candidates = [`${prefix}.py`, `${prefix}/__init__.py`].map((p) => path.posix.normalize(p));
    for (const c of candidates) {
      if (allFileSet.has(c)) return c;
    }
    return null;
  }

  if (lang === 'rust') {
    const seg = specifier.replace(/^\.\//, '').split('::')[0];
    const candidates = [
      path.posix.normalize(path.posix.join(fromDir, `${seg}.rs`)),
      path.posix.normalize(path.posix.join(fromDir, seg, 'mod.rs')),
      `src/${seg}.rs`,
      `src/${seg}/mod.rs`,
    ];
    for (const c of candidates) {
      if (allFileSet.has(c)) return c;
    }
    return null;
  }

  if (lang === 'go') {
    const suffix = specifier.split('/').slice(-1)[0];
    for (const file of allFileSet) {
      if (file.endsWith('.go') && path.posix.dirname(file).endsWith(suffix) && file !== fromId) {
        return file;
      }
    }
  }

  return null;
}

export function collectGitChurn(rootDir: string, maxCommits = 200): Map<string, number> {
  const churn = new Map<string, number>();
  try {
    const out = execFileSync(
      'git',
      ['log', `-n`, String(maxCommits), '--name-only', '--pretty=format:'],
      {
        cwd: rootDir,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 3000,
      },
    );
    for (const line of out.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      churn.set(trimmed, (churn.get(trimmed) ?? 0) + 1);
    }
  } catch {
    // Gracefully skip when directory is not a git repo
  }
  return churn;
}

export function scanRepositoryFiles(
  rootDir: string,
  options: { maxFiles?: number } = {},
): { nodes: FileNode[]; edges: DependencyEdge[] } {
  const resolvedRoot = path.resolve(rootDir);
  const maxFiles = options.maxFiles ?? 600;
  const relFiles: Array<{ rel: string; full: string; lang: LanguageId; config?: ImportPaths }> = [];

  const walk = (dir: string, config?: ImportPaths) => {
    if (relFiles.length >= maxFiles) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    if (entries.some((entry) => entry.isFile() && entry.name === 'tsconfig.json')) {
      config = readImportPaths(dir, resolvedRoot);
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (relFiles.length >= maxFiles) return;
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
        walk(path.join(dir, entry.name), config);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        const lang = EXT_TO_LANG[ext];
        if (!lang) continue;
        const full = path.join(dir, entry.name);
        const rel = toPosix(path.relative(resolvedRoot, full));
        relFiles.push({ rel, full, lang, config });
      }
    }
  };

  walk(resolvedRoot);

  const fileSet = new Set(relFiles.map((f) => f.rel));
  const churnMap = collectGitChurn(resolvedRoot);
  const nodes: FileNode[] = [];
  const edgeKeys = new Set<string>();
  const edges: DependencyEdge[] = [];

  const jvmIndex = new Map<string, string | null>();
  const jvmSources = new Map<string, string>();
  for (const item of relFiles) {
    if (!isJvm(item.lang)) continue;
    try {
      const source = fs.readFileSync(item.full, 'utf8');
      indexJvmFile(jvmIndex, source, item.lang, item.rel);
      jvmSources.set(item.rel, source);
    } catch {
      continue;
    }
  }

  for (const item of relFiles) {
    let source: string;
    try {
      source = jvmSources.get(item.rel) ?? fs.readFileSync(item.full, 'utf8');
    } catch {
      continue;
    }
    const lines = source ? source.split('\n').length : 0;
    const exports = extractExports(source, item.lang);
    const dir = path.posix.dirname(item.rel);
    nodes.push({
      id: item.rel,
      name: path.posix.basename(item.rel),
      dir: dir === '.' ? '' : dir,
      language: item.lang,
      layer: classifyLayer(item.rel),
      lines,
      exports,
      churn: churnMap.get(item.rel) ?? 0,
      fanIn: 0,
      fanOut: 0,
      blastCount: 0,
      riskScore: 0,
    });

    for (const raw of extractRawImports(source, item.lang)) {
      const target = resolveImport(item.rel, item.lang, raw.specifier, fileSet, item.config, jvmIndex);
      if (!target || target === item.rel) continue;
      const key = `${item.rel}->${target}`;
      if (edgeKeys.has(key)) continue;
      edgeKeys.add(key);
      edges.push({ from: item.rel, to: target, kind: raw.kind });
    }
  }

  return { nodes, edges };
}
