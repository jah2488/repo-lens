import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, renderFlow } from '@coldtea/pr-lens-renderer';
import type { GraphDoc } from '@coldtea/pr-lens-schema';
import { sourceLineCount } from './core.mts';
import { git, gitRaw } from './run.mts';
import { buildMap, checkMap, parseHunks, type Diff, type MapInput } from './map-core.mts';
import type { AuditConfig, ImportInventory, MapReport, MapView, MapViews, Report } from './model.mts';

export function renderViews(doc: GraphDoc): MapViews {
  // The theme never moves anything, so one atlas answers for both images.
  const pair = (draw: (theme: 'dark' | 'light') => ReturnType<typeof render>): MapView => { const dark = draw('dark'); return { dark: dark.svg, light: draw('light').svg, width: dark.width, height: dark.height, atlas: dark.atlas }; };
  return {
    architecture: pair(theme => render(doc, { lens: 'architecture', theme })),
    flows: Object.fromEntries(doc.flows.map(flow => [flow.id, pair(theme => renderFlow(doc, flow, theme))])),
    dataModel: doc.dataModel ? pair(theme => render(doc, { lens: 'data-model', theme })) : null,
  };
}

/** Compares the audited working tree with its merge base, so the map's change marks match the files the report shows. */
export function readDiff(root: string, ref: string, input: MapInput): Diff {
  const sha = git(root, 'merge-base', ref, 'HEAD');
  const removed = [...input.nodes, ...input.edges, ...(input.flows ?? []).flatMap(flow => flow.messages ?? []), ...(input.dataModel?.tables ?? [])].filter(item => item.removed).flatMap(item => (item.files ?? []).map(cite => cite.path));
  // Without --full-name, ls-tree lists paths relative to the audit root, matching the inventory.
  const basePaths = git(root, 'ls-tree', '-r', '-z', '--name-only', sha).split('\0').filter(Boolean);
  return {
    ref, sha, basePaths,
    baseLines: Object.fromEntries([...new Set(removed)].filter(path => basePaths.includes(path)).map(path => [path, sourceLineCount(gitRaw(root, 'show', `${sha}:./${path}`))])),
    // Explicit prefixes, context and --relative keep user Git config and a subdirectory root from changing what the parser reads.
    ...parseHunks(git(root, '-c', 'core.quotePath=false', 'diff', '--no-renames', '--no-ext-diff', '--no-color', '--src-prefix=a/', '--dst-prefix=b/', '--inter-hunk-context=0', '--relative', '-U0', sha, '--')),
  };
}

/** Reads the authored map, if any, and builds it against the report; a base ref that cannot be compared becomes a stated limit. */
export function loadMap(config: Pick<AuditConfig, 'root' | 'map' | 'mapBase'>, report: Report, imports?: ImportInventory): MapReport | null {
  const path = config.map && resolve(config.root, config.map);
  if (!path || !existsSync(path)) return null;
  const input = JSON.parse(readFileSync(path, 'utf8')) as MapInput;
  checkMap(input, report.sourceDigest);
  const compared = (): Diff | string | undefined => { if (!config.mapBase) return undefined; try { return readDiff(config.root, config.mapBase, input); } catch (error) { return String((error as { stderr?: string }).stderr || error).trim().split('\n')[0]; } };
  const diff = compared();
  if (typeof diff !== 'string') return buildMap(input, report, { diff, importsByFile: imports });
  const map = buildMap(input, report, { importsByFile: imports });
  return { ...map, limitations: [...map.limitations, `Base ref ${config.mapBase} could not be compared, so nothing on this map is marked as a change: ${diff}`] };
}
