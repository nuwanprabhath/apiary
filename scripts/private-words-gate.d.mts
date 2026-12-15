export interface AddedLine { file: string; line: number; text: string }
export function privateWords(fileText: string, host: string): string[]
export function addedLines(diff: string): AddedLine[]
export function privateWordProblems(lines: AddedLine[], words: string[]): string[]
