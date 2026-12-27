export const sourceLineCount = (source: string): number => source === '' ? 0 : source.split('\n').length - Number(source.endsWith('\n'));
