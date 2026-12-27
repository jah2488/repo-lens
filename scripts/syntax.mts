import { getFiletypeFromFileName, getSharedHighlighter } from '@pierre/diffs';
import type { SourceFile } from './model.mts';

const themes = { dark: 'pierre-dark', light: 'pierre-light' };
const painter = await getSharedHighlighter({ preferredHighlighter: 'highlights', langs: [], themes: ['pierre-dark','pierre-light'] });
export function syntaxLines(path: string, source: string) {
  return painter.codeToTokens(source, { lang: getFiletypeFromFileName(path), themes, defaultColor: false }).tokens.map(line =>
    line.map(t => [t.content.length, t.htmlStyle?.['--hls-dark'] ?? '', t.htmlStyle?.['--hls-light'] ?? ''] as const));
}
export function syntaxIndex(files: readonly SourceFile[]) {
  const palette = new Map<string, number>();
  const rows = files.map(f => syntaxLines(f.path, f.source).map(line => line.flatMap(([length,dark,light]) => {
    const key = dark+' '+light;
    if (!palette.has(key)) palette.set(key,palette.size);
    return [length,palette.get(key)!];
  })));
  return { rows, colors:[...palette.keys()].map(pair => pair.split(' ')) };
}
