import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { renderAgentsBlueprint, renderArchitectureSvg, renderDiffMarkdown } from '../src/generators.js';
import { analyzeDiffImpact, analyzeRepository, computeBlastRadius } from '../src/graph.js';
import { startExplorerServer } from '../src/server.js';
import { renderExplorerHtml } from '../src/ui.js';

function createFixtureRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blastmap-fixture-'));
  const write = (rel: string, content: string) => {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  };

  write('src/config/env.ts', 'export const PORT = 3000;\n');
  write('src/db/store.ts', "import { PORT } from '../config/env.js';\nexport function queryUser(id: string) { return { id, PORT }; }\n");
  write('src/core/auth.ts', "import { queryUser } from '../db/store.js';\nimport { auditLog } from './audit.js';\nexport function verifySession(id: string) { auditLog(id); return queryUser(id); }\n");
  // Intentional cycle: auth <-> audit
  write('src/core/audit.ts', "import { verifySession } from './auth.js';\nexport function auditLog(id: string) { return Boolean(verifySession && id); }\n");
  write('src/routes/users.ts', "import { verifySession } from '../core/auth.js';\nexport function handleUser(id: string) { return verifySession(id); }\n");
  write('src/server.ts', "import { handleUser } from './routes/users.js';\nexport function start() { return handleUser('1'); }\n");
  write('src/core/orphan.ts', 'export const unusedHelper = 42;\n');
  write('test/auth.test.ts', "import { verifySession } from '../src/core/auth.js';\nconsole.log(verifySession);\n");

  return dir;
}

describe('blastmap static graph, blast radius, cycles & generators', () => {
  it('scans multi-layer TS repo, traces transitive blast radius, detects cycles and orphans', () => {
    const dir = createFixtureRepo();
    try {
      const graph = analyzeRepository(dir);
      assert.equal(graph.stats.totalFiles, 8);
      assert.ok(graph.stats.totalEdges >= 7);

      // Circular dependency: auth.ts <-> audit.ts
      assert.equal(graph.cycles.length, 1);
      assert.equal(graph.cycles[0].length, 2);
      assert.ok(graph.cycles[0].includes('src/core/auth.ts'));
      assert.ok(graph.cycles[0].includes('src/core/audit.ts'));

      // Orphan detection
      assert.ok(graph.orphans.includes('src/core/orphan.ts'));

      // Blast radius of editing src/config/env.ts should propagate all the way to server.ts and auth.test.ts!
      const blast = computeBlastRadius(graph, 'src/config/env.ts');
      assert.deepEqual(blast.directDependents, ['src/db/store.ts']);
      assert.ok(blast.allImpacted.includes('src/routes/users.ts'));
      assert.ok(blast.allImpacted.includes('src/server.ts'));
      assert.ok(blast.impactedTests.includes('test/auth.test.ts'));
      assert.ok(blast.impactedEntries.includes('src/server.ts'));
      assert.ok(blast.impactedRoutes.includes('src/routes/users.ts'));
      assert.ok(['HIGH', 'CRITICAL'].includes(blast.riskTier));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('resolves tsconfig paths and baseUrl from the importing project', () => {
    const dir = createFixtureRepo();
    try {
      fs.writeFileSync(path.join(dir, 'tsconfig.json'), `{
        // Keep comment markers inside quoted keys and values.
        "compilerOptions": {
          "baseUrl": "src",
          "paths": {
            "@/*": ["missing/*", "core/*"],
            "@/db/*": ["db/*"], /* more specific */
            "settings": ["config/env",],
          },
        },
      }`);
      fs.writeFileSync(path.join(dir, 'src/server.ts'), [
        "import { queryUser } from '@/db/store.js';",
        "import { verifySession } from '@/auth';",
        "import { PORT } from 'settings';",
        "import { handleUser } from 'routes/users';",
        "import { external } from 'unmapped-package';",
      ].join('\n'));
      fs.writeFileSync(path.join(dir, 'test/tsconfig.json'),
        '{"compilerOptions":{"paths":{"@/*":["../src/config/*"]}}}');
      fs.writeFileSync(path.join(dir, 'test/auth.test.ts'), "import { PORT } from '@/env';");

      const { edges } = analyzeRepository(dir);
      const targets = (from: string) =>
        edges.filter((edge) => edge.from === from).map((edge) => edge.to).sort();
      assert.deepEqual(targets('src/server.ts'), [
        'src/config/env.ts', 'src/core/auth.ts', 'src/db/store.ts', 'src/routes/users.ts',
      ]);
      assert.deepEqual(targets('test/auth.test.ts'), ['src/config/env.ts']);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('generates valid XML isometric architecture SVG, AGENTS.md blueprint, and PR diff markdown', () => {
    const dir = createFixtureRepo();
    try {
      const graph = analyzeRepository(dir);

      const svg = renderArchitectureSvg(graph);
      assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'));
      assert.ok(svg.includes('BLASTMAP'));
      assert.ok(!svg.includes(' & '), 'SVG must escape all ampersands as &amp;');
      assert.ok(svg.endsWith('</svg>'));

      const blueprint = renderAgentsBlueprint(graph);
      assert.ok(blueprint.includes('# Architecture Blueprint'));
      assert.ok(blueprint.includes('High Blast-Radius Keystones'));
      assert.ok(blueprint.includes('Circular Dependencies'));

      const diff = analyzeDiffImpact(graph, {
        baseRef: 'main',
        changedFiles: ['src/db/store.ts'],
      });
      assert.ok(diff.impactedTests.includes('test/auth.test.ts'));
      const md = renderDiffMarkdown(diff);
      assert.ok(md.includes('BlastMap PR Impact Report'));
      assert.ok(md.includes('test/auth.test.ts'));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('serves interactive explorer, JSON graph API, blast API, SVG, and AGENTS.md over HTTP', async () => {
    const dir = createFixtureRepo();
    const graph = analyzeRepository(dir);
    const running = await startExplorerServer(graph, { port: 0 });
    try {
      const htmlRes = await fetch(running.url);
      assert.equal(htmlRes.status, 200);
      assert.ok((await htmlRes.text()).includes('BLASTMAP'));

      const blastRes = await fetch(`${running.url}/api/blast?file=src/db/store.ts`);
      assert.equal(blastRes.status, 200);
      const blast = (await blastRes.json()) as { impactedTests: string[] };
      assert.ok(blast.impactedTests.includes('test/auth.test.ts'));

      const svgRes = await fetch(`${running.url}/architecture.svg`);
      assert.equal(svgRes.status, 200);
      assert.ok((await svgRes.text()).startsWith('<svg '));

      const agentsRes = await fetch(`${running.url}/AGENTS.md`);
      assert.equal(agentsRes.status, 200);
      assert.ok((await agentsRes.text()).includes('Architecture Blueprint'));
    } finally {
      await running.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('renders a Download SVG button in the explorer that saves <repo>-architecture.svg', () => {
    const dir = createFixtureRepo();
    try {
      const graph = analyzeRepository(dir);
      const html = renderExplorerHtml(graph);
      assert.ok(html.includes('id="downloadSvg"'), 'explorer must have a Download SVG button');
      assert.ok(html.includes('Download SVG'));
      assert.ok(html.includes("new Blob([archSvg], { type: 'image/svg+xml' })"));
      assert.ok(html.includes("a.download = graph.repoName + '-architecture.svg'"));
      assert.ok(html.includes('URL.createObjectURL'));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('JVM source scanning', () => {
  it('tracks ordinary Java and Kotlin imports across source roots', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blastmap-jvm-'));
    const catalog = 'library/src/main/java/sample/catalog/Catalog.java';
    const pricing = 'library/src/main/kotlin/sample/pricing/Price.kt';
    const report = 'app/src/main/kotlin/sample/report/Report.kt';
    const javaApp = 'app/src/main/java/sample/app/App.java';
    const sources = {
      [catalog]: [
        'package sample.catalog;',
        'public final class Catalog {}',
        'class PackageHelper {}',
      ],
      [pricing]: [
        'package sample.pricing',
        'import sample.catalog.Catalog',
        'data class Price(val cents: Int)',
        'internal fun samplePrice() = Price(100)',
      ],
      [report]: [
        'package sample.report',
        'import sample.pricing.Price as ReportPrice',
        'import sample.external.Missing',
        '// import sample.catalog.Catalog',
        'object Report',
      ],
      [javaApp]: [
        'package sample.app;',
        'import sample.pricing.Price;',
        'import static sample.catalog.Catalog.*;',
        'import sample.catalog.*;',
        '/* import sample.report.Report; */',
        'public class App {}',
      ],
    };

    try {
      for (const [file, source] of Object.entries(sources)) {
        const full = path.join(dir, file);
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, source.join('\n'));
      }
      const graph = analyzeRepository(dir);
      const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
      assert.equal(nodes.size, 4);
      assert.equal(nodes.get(catalog)?.language, 'java');
      assert.deepEqual(nodes.get(catalog)?.exports, ['Catalog']);
      assert.equal(nodes.get(pricing)?.language, 'kotlin');
      assert.deepEqual(nodes.get(pricing)?.exports, ['Price']);
      assert.deepEqual(nodes.get(report)?.exports, ['Report']);

      const targets = (from: string) =>
        graph.edges.filter((edge) => edge.from === from).map((edge) => edge.to).sort();
      assert.deepEqual(targets(javaApp), [catalog, pricing].sort());
      assert.deepEqual(targets(pricing), [catalog]);
      assert.deepEqual(targets(report), [pricing]);
      assert.deepEqual(computeBlastRadius(graph, catalog).allImpacted.sort(), [javaApp, pricing, report].sort());
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('does not guess a source file for an ambiguous JVM symbol', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blastmap-jvm-'));
    try {
      for (const sourceSet of ['main', 'test']) {
        const rel = path.join(dir, 'src', sourceSet, 'java', 'sample');
        fs.mkdirSync(rel, { recursive: true });
        fs.writeFileSync(path.join(rel, 'Label.java'), 'package sample;\npublic class Label {}\n');
      }
      fs.writeFileSync(path.join(dir, 'View.kt'), 'package sample.app\nimport sample.Label\nclass View\n');
      const graph = analyzeRepository(dir);
      assert.equal(graph.nodes.length, 3);
      assert.deepEqual(graph.edges, []);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
