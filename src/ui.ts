import { renderAgentsBlueprint, renderArchitectureSvg } from './generators.js';
import type { RepoGraph } from './types.js';

function escapeHtml(s: string): string {
  return s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

/**
 * Renders the zero-dependency interactive Isometric Codebase Explorer &
 * Blast-Radius Simulator served locally by `npx blastmap`.
 */
export function renderExplorerHtml(graph: RepoGraph): string {
  const safeGraph = JSON.stringify(graph).replaceAll('</', '<\\/');
  const blueprint = renderAgentsBlueprint(graph);
  const archSvg = renderArchitectureSvg(graph);
  const safeBlueprint = JSON.stringify(blueprint).replaceAll('</', '<\\/');
  const safeSvg = JSON.stringify(archSvg).replaceAll('</', '<\\/');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>${escapeHtml(graph.repoName)} — BlastMap Explorer</title>
<style>
  :root { --bg:#0b0e14; --panel:#121722; --card:#171d2b; --line:#263044; --ink:#f1f5f9; --muted:#8e9bb3; --accent:#ff5e1a; --cyan:#38bdf8; --green:#22c55e; --amber:#f59e0b; --purple:#a855f7; }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--bg); color:var(--ink); font-family:ui-sans-serif,system-ui,-apple-system,sans-serif; min-height:100vh; }
  .mono { font-family:ui-monospace,"SFMono-Regular",Menlo,Consolas,monospace; }
  .top { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:12px; padding:14px 20px; border-bottom:1px solid var(--line); background:var(--panel); }
  .brand { font-weight:800; font-size:16px; letter-spacing:.04em; display:flex; align-items:center; gap:10px; }
  .dot { width:10px; height:10px; border-radius:3px; background:var(--accent); }
  .tabs { display:flex; gap:6px; flex-wrap:wrap; }
  .tab { appearance:none; border:1px solid var(--line); background:var(--card); color:var(--muted); padding:7px 12px; border-radius:9px; font-size:12px; font-weight:700; cursor:pointer; }
  .tab.on { background:var(--accent); color:#fff; border-color:var(--accent); }
  .layout { display:grid; grid-template-columns:1fr 360px; min-height:calc(100vh - 59px); }
  @media (max-width:960px){ .layout { grid-template-columns:1fr; } }
  .canvas-wrap { padding:20px; overflow:auto; }
  .side { border-left:1px solid var(--line); background:var(--panel); padding:18px; display:flex; flex-direction:column; gap:14px; }
  .stats { display:grid; grid-template-columns:repeat(4,1fr); gap:10px; margin-bottom:16px; }
  .stat { background:var(--panel); border:1px solid var(--line); border-radius:12px; padding:12px; }
  .stat-k { font-size:10px; font-weight:800; letter-spacing:.1em; color:var(--muted); text-transform:uppercase; }
  .stat-v { font-size:24px; font-weight:800; margin-top:4px; }
  .search { width:100%; padding:9px 12px; border-radius:10px; border:1px solid var(--line); background:var(--bg); color:var(--ink); font-size:13px; margin-bottom:12px; }

  .layer-stack { display:flex; flex-direction:column; gap:14px; }
  .plane { background:linear-gradient(135deg, rgba(255,255,255,.03), rgba(255,255,255,.01)); border:1px solid var(--line); border-radius:16px; padding:14px; position:relative; }
  .plane-hd { display:flex; justify-content:space-between; align-items:center; font-size:11px; font-weight:800; letter-spacing:.1em; color:var(--muted); margin-bottom:10px; }
  .nodes { display:flex; flex-wrap:wrap; gap:8px; }
  .node { appearance:none; border:1.5px solid var(--line); background:var(--card); color:var(--ink); border-radius:10px; padding:8px 11px; font-size:12px; font-weight:700; cursor:pointer; transition:all .15s ease; text-align:left; }
  .node:hover { border-color:var(--cyan); transform:translateY(-1px); }
  .node.selected { border-color:var(--accent); background:rgba(255,94,26,.2); box-shadow:0 0 0 2px rgba(255,94,26,.35); }
  .node.hop1 { border-color:#ff5e1a; background:rgba(255,94,26,.16); }
  .node.hop2 { border-color:#f59e0b; background:rgba(245,158,11,.14); }
  .node.test-hit { border-color:#22c55e; background:rgba(34,197,94,.16); }
  .node.upstream { border-color:#38bdf8; background:rgba(56,189,248,.14); }
  .node.dim { opacity:.32; }
  .nsub { display:block; font-size:10px; color:var(--muted); font-weight:500; margin-top:2px; }

  .panel-box { background:var(--card); border:1px solid var(--line); border-radius:12px; padding:12px; }
  .pill { display:inline-block; padding:3px 8px; border-radius:999px; font-size:11px; font-weight:800; }
  .pill.CRITICAL { background:#dc2626; color:#fff; }
  .pill.HIGH { background:#ea580c; color:#fff; }
  .pill.MODERATE { background:#d97706; color:#fff; }
  .pill.LOW { background:#16a34a; color:#fff; }
  .list { margin:8px 0 0; padding:0; list-style:none; display:flex; flex-direction:column; gap:5px; max-height:170px; overflow:auto; font-size:12px; }
  .list li { padding:5px 8px; background:var(--bg); border-radius:7px; border:1px solid var(--line); }
  pre.code { margin:0; background:var(--bg); border:1px solid var(--line); border-radius:12px; padding:14px; font-size:12px; overflow:auto; white-space:pre-wrap; line-height:1.5; }
  .hidden { display:none; }
</style>
</head>
<body>
  <header class="top">
    <div class="brand mono"><span class="dot"></span>BLASTMAP // ${escapeHtml(graph.repoName.toUpperCase())}</div>
    <div class="tabs">
      <button class="tab on" data-v="map" type="button">Blast-Radius Map</button>
      <button class="tab" data-v="cycles" type="button">Cycles (${graph.stats.cycleCount})</button>
      <button class="tab" data-v="agents" type="button">AGENTS.md Blueprint</button>
      <button class="tab" data-v="svg" type="button">Isometric SVG</button>
    </div>
  </header>

  <div class="layout">
    <div class="canvas-wrap">
      <div class="stats">
        <div class="stat"><div class="stat-k">Source Files</div><div class="stat-v mono">${graph.stats.totalFiles}</div></div>
        <div class="stat"><div class="stat-k">Internal Edges</div><div class="stat-v mono">${graph.stats.totalEdges}</div></div>
        <div class="stat"><div class="stat-k">Circular Cycles</div><div class="stat-v mono">${graph.stats.cycleCount}</div></div>
        <div class="stat"><div class="stat-k">Orphan Modules</div><div class="stat-v mono">${graph.stats.orphanCount}</div></div>
      </div>

      <div id="view-map">
        <input class="search mono" id="filterInput" placeholder="Filter files by path, export, or layer…"/>
        <div class="layer-stack" id="layerStack"></div>
      </div>

      <div id="view-cycles" class="hidden">
        <div class="panel-box">
          <div class="stat-k" style="margin-bottom:8px;">Circular Dependencies (Tarjan SCC)</div>
          <div id="cyclesList"></div>
        </div>
      </div>

      <div id="view-agents" class="hidden">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
          <span class="stat-k">Ready-to-paste AGENTS.md / CLAUDE.md Architecture Map</span>
          <button class="tab on" id="copyBlueprint" type="button">Copy Markdown</button>
        </div>
        <pre class="code mono" id="agentsPre"></pre>
      </div>

      <div id="view-svg" class="hidden">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
          <span class="stat-k">README-ready Isometric Architecture SVG</span>
          <span style="display:flex;gap:8px;">
            <button class="tab on" id="copySvg" type="button">Copy SVG</button>
            <button class="tab on" id="downloadSvg" type="button">Download SVG</button>
          </span>
        </div>
        <div id="svgPreview" style="border-radius:14px;overflow:hidden;border:1px solid var(--line);"></div>
      </div>
    </div>

    <aside class="side">
      <div class="panel-box">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <span class="stat-k">Blast-Radius Inspector</span>
          <span class="pill LOW" id="riskBadge">SELECT FILE</span>
        </div>
        <div class="mono" id="selPath" style="font-size:14px;font-weight:800;margin-top:8px;word-break:break-all;">Click any file node</div>
        <div id="selMeta" class="mono" style="font-size:11px;color:var(--muted);margin-top:5px;">Click a module to simulate editing it and trace every downstream file, route, and test impacted.</div>
      </div>

      <div class="panel-box">
        <div class="stat-k">Downstream Impacted Files (<span id="impCount">0</span>)</div>
        <ul class="list mono" id="impList"></ul>
      </div>

      <div class="panel-box">
        <div class="stat-k">Tests To Run (<span id="testCount">0</span>)</div>
        <ul class="list mono" id="testList"></ul>
      </div>

      <div class="panel-box">
        <div class="stat-k">Direct Upstream Dependencies (<span id="upCount">0</span>)</div>
        <ul class="list mono" id="upList"></ul>
      </div>
    </aside>
  </div>

<script>
(function() {
  var graph = ${safeGraph};
  var blueprint = ${safeBlueprint};
  var archSvg = ${safeSvg};
  var selectedId = null;

  var LAYERS = [
    ['entry', 'ENTRY & CLI'],
    ['route', 'ROUTES & API'],
    ['ui', 'UI & VIEWS'],
    ['core', 'CORE LOGIC'],
    ['data', 'DATA & STORE'],
    ['config', 'CONFIG & TYPES'],
    ['test', 'TEST SUITE']
  ];

  var nodeMap = {};
  var reverse = {};
  var forward = {};
  graph.nodes.forEach(function(n) { nodeMap[n.id] = n; reverse[n.id] = []; forward[n.id] = []; });
  graph.edges.forEach(function(e) {
    if (reverse[e.to]) reverse[e.to].push(e.from);
    if (forward[e.from]) forward[e.from].push(e.to);
  });

  function computeBlast(target) {
    var depths = {};
    var visited = {}; visited[target] = true;
    var q = [{ id: target, d: 0 }];
    while (q.length) {
      var cur = q.shift();
      (reverse[cur.id] || []).forEach(function(dep) {
        if (!visited[dep]) {
          visited[dep] = true;
          depths[dep] = cur.d + 1;
          q.push({ id: dep, d: cur.d + 1 });
        }
      });
    }
    return depths;
  }

  function renderStack(filter) {
    var q = (filter || '').toLowerCase();
    var depths = selectedId ? computeBlast(selectedId) : {};
    var upstream = {};
    if (selectedId) (forward[selectedId] || []).forEach(function(u) { upstream[u] = true; });

    var html = '';
    LAYERS.forEach(function(pair) {
      var layerId = pair[0], title = pair[1];
      var items = graph.nodes.filter(function(n) {
        if (n.layer !== layerId) return false;
        if (!q) return true;
        return n.id.toLowerCase().indexOf(q) !== -1 || n.exports.join(' ').toLowerCase().indexOf(q) !== -1;
      });
      if (!items.length) return;
      html += '<div class="plane"><div class="plane-hd"><span>' + title + '</span><span class="mono">' + items.length + ' files</span></div><div class="nodes">';
      items.forEach(function(n) {
        var cls = 'node mono';
        if (selectedId) {
          if (n.id === selectedId) cls += ' selected';
          else if (depths[n.id]) cls += (n.layer === 'test' ? ' test-hit' : (depths[n.id] === 1 ? ' hop1' : ' hop2'));
          else if (upstream[n.id]) cls += ' upstream';
          else cls += ' dim';
        }
        html += '<button class="' + cls + '" data-id="' + n.id + '" type="button">' + n.name +
          '<span class="nsub">blast ' + n.blastCount + ' · ' + n.lines + 'L</span></button>';
      });
      html += '</div></div>';
    });
    var stack = document.getElementById('layerStack');
    stack.innerHTML = html || '<div class="panel-box">No matching files.</div>';
    stack.querySelectorAll('.node').forEach(function(btn) {
      btn.addEventListener('click', function() { selectNode(btn.getAttribute('data-id')); });
    });
  }

  function selectNode(id) {
    selectedId = id;
    var n = nodeMap[id];
    var depths = computeBlast(id);
    var impacted = Object.keys(depths).sort(function(a, b) { return depths[a] - depths[b]; });
    var tests = impacted.filter(function(x) { return nodeMap[x] && nodeMap[x].layer === 'test'; });
    var ups = forward[id] || [];
    var pct = Math.round((impacted.length / Math.max(1, graph.nodes.length - 1)) * 100);
    var tier = pct >= 40 || impacted.length >= 20 ? 'CRITICAL' : (pct >= 20 || impacted.length >= 8 ? 'HIGH' : (impacted.length >= 3 ? 'MODERATE' : 'LOW'));

    document.getElementById('selPath').textContent = n.id;
    document.getElementById('selMeta').textContent = n.language + ' · ' + n.layer + ' · ' + n.lines + ' lines · fan-in ' + n.fanIn + ' · fan-out ' + n.fanOut + ' · git churn ' + n.churn;
    var badge = document.getElementById('riskBadge');
    badge.textContent = tier + ' (' + pct + '%)';
    badge.className = 'pill ' + tier;

    document.getElementById('impCount').textContent = String(impacted.length);
    document.getElementById('impList').innerHTML = impacted.map(function(x) {
      return '<li>[hop ' + depths[x] + '] ' + x + '</li>';
    }).join('') || '<li>No downstream dependents</li>';

    document.getElementById('testCount').textContent = String(tests.length);
    document.getElementById('testList').innerHTML = tests.map(function(x) { return '<li>✔ ' + x + '</li>'; }).join('') || '<li>No direct/transitive tests linked</li>';

    document.getElementById('upCount').textContent = String(ups.length);
    document.getElementById('upList').innerHTML = ups.map(function(x) { return '<li>→ ' + x + '</li>'; }).join('') || '<li>Leaf module (0 internal imports)</li>';

    renderStack(document.getElementById('filterInput').value);
  }

  document.getElementById('filterInput').addEventListener('input', function(e) { renderStack(e.target.value); });
  document.getElementById('agentsPre').textContent = blueprint;
  document.getElementById('svgPreview').innerHTML = archSvg;
  document.getElementById('cyclesList').innerHTML = graph.cycles.length
    ? graph.cycles.map(function(c) { return '<div class="mono" style="padding:8px;margin-bottom:6px;background:var(--bg);border-radius:8px;border:1px solid var(--line);">' + c.join(' → ') + ' → ' + c[0] + '</div>'; }).join('')
    : '<div class="mono" style="color:var(--green);">✔ Zero circular dependencies detected.</div>';

  document.querySelectorAll('.tab[data-v]').forEach(function(btn) {
    btn.addEventListener('click', function() {
      document.querySelectorAll('.tab[data-v]').forEach(function(b) { b.classList.remove('on'); });
      btn.classList.add('on');
      var target = btn.getAttribute('data-v');
      ['map', 'cycles', 'agents', 'svg'].forEach(function(v) {
        document.getElementById('view-' + v).classList.toggle('hidden', v !== target);
      });
    });
  });

  document.getElementById('copyBlueprint').addEventListener('click', function() {
    navigator.clipboard && navigator.clipboard.writeText(blueprint);
    this.textContent = 'Copied!';
    setTimeout(function() { document.getElementById('copyBlueprint').textContent = 'Copy Markdown'; }, 1400);
  });
  document.getElementById('copySvg').addEventListener('click', function() {
    navigator.clipboard && navigator.clipboard.writeText(archSvg);
    this.textContent = 'Copied!';
    setTimeout(function() { document.getElementById('copySvg').textContent = 'Copy SVG'; }, 1400);
  });

  document.getElementById('downloadSvg').addEventListener('click', function() {
    var blob = new Blob([archSvg], { type: 'image/svg+xml' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = graph.repoName + '-architecture.svg';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    this.textContent = 'Downloaded!';
    setTimeout(function() { document.getElementById('downloadSvg').textContent = 'Download SVG'; }, 1400);
  });

  renderStack('');
  if (graph.nodes.length) {
    var top = graph.nodes.slice().sort(function(a, b) { return b.riskScore - a.riskScore; })[0];
    selectNode(top.id);
  }
})();
</script>
</body>
</html>`;
}
