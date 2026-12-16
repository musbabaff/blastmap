export type ArchLayer = 'entry' | 'route' | 'ui' | 'core' | 'data' | 'config' | 'test';

export type LanguageId = 'typescript' | 'javascript' | 'python' | 'go' | 'rust' | 'java' | 'kotlin';

export interface FileNode {
  id: string;
  name: string;
  dir: string;
  language: LanguageId;
  layer: ArchLayer;
  lines: number;
  exports: string[];
  churn: number;
  fanIn: number;
  fanOut: number;
  blastCount: number;
  riskScore: number;
}

export interface DependencyEdge {
  from: string;
  to: string;
  kind: 'static' | 'dynamic' | 'reexport';
}

export interface BlastRadiusResult {
  target: string;
  directDependents: string[];
  transitiveDependents: string[];
  allImpacted: string[];
  impactedByDepth: Record<string, number>;
  impactedEntries: string[];
  impactedRoutes: string[];
  impactedTests: string[];
  upstreamDeps: string[];
  blastPercent: number;
  riskTier: 'LOW' | 'MODERATE' | 'HIGH' | 'CRITICAL';
}

export interface RepoGraph {
  repoName: string;
  rootDir: string;
  scannedAt: string;
  nodes: FileNode[];
  edges: DependencyEdge[];
  cycles: string[][];
  orphans: string[];
  stats: {
    totalFiles: number;
    totalLines: number;
    totalEdges: number;
    cycleCount: number;
    orphanCount: number;
    languages: Record<string, number>;
    layers: Record<ArchLayer, number>;
  };
}

export interface DiffImpactReport {
  baseRef: string;
  changedFiles: string[];
  totalImpacted: string[];
  impactedEntries: string[];
  impactedRoutes: string[];
  impactedTests: string[];
  riskTier: 'LOW' | 'MODERATE' | 'HIGH' | 'CRITICAL';
  cycles: string[][];
}
