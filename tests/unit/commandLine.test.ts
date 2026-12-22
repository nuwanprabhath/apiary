import { describe, expect, it } from 'vitest'
import { splitCommand } from '@shared/commandLine'

const argv = (text: string): string[] => {
  const r = splitCommand(text)
  if ('problem' in r) throw new Error(r.problem)
  return r.argv
}
const problem = (text: string): string => {
  const r = splitCommand(text)
  return 'problem' in r ? r.problem : ''
}

describe('splitCommand', () => {
  it('splits on runs of spaces and tabs', () => {
    expect(argv('  git   -C\t/srv/app status ')).toEqual(['git', '-C', '/srv/app', 'status'])
  })

  it('keeps quoted text as one word, joins what touches it, and keeps an empty quoted word', () => {
    expect(argv(`a 'b c' "d e" f" g"h '' ""`)).toEqual(['a', 'b c', 'd e', 'f gh', '', ''])
  })

  it('a backslash keeps the next character, only before " and \\ inside double quotes, and is plain text inside single quotes', () => {
    expect(argv(String.raw`my\ file a\"b`)).toEqual(['my file', 'a"b'])
    expect(argv(String.raw`"say \"hi\" \\ \n"`)).toEqual([String.raw`say "hi" \ \n`])
    expect(argv(String.raw`'a\b'`)).toEqual([String.raw`a\b`])
  })

  it('does not expand variables, globs or ~', () => {
    expect(argv('echo $HOME *.txt ~')).toEqual(['echo', '$HOME', '*.txt', '~'])
  })

  it.each(['say "hi', "say 'hi", 'say hi"'])('refuses an unclosed quote: %s', (text) => {
    expect(problem(text)).toMatch(/quote/)
  })

  it('refuses a backslash with nothing after it', () => {
    expect(problem('ls \\')).toMatch(/backslash/)
  })

  it.each([
    ['ps | wc', '|'], ['a && b', '&'], ['a; b', ';'], ['a <b', '<'], ['a 2>/dev/null', '>'], ['echo `id`', '`'], ['echo $(id)', '$('],
    ['curl http://h/?a=1&b=2', '&'],
  ])('refuses the unquoted shell operator in: %s', (text, operator) => {
    expect(problem(text)).toContain(operator)
    expect(problem(text)).toMatch(/without a shell/)
  })

  it('takes the same characters when they are quoted or escaped', () => {
    expect(argv(String.raw`grep "a|b" 'c;d' e\&f '$(x)'`)).toEqual(['grep', 'a|b', 'c;d', 'e&f', '$(x)'])
  })

  it.each(['', '   ', '""', "'' x"])('refuses a command with no program: "%s"', (text) => {
    expect(problem(text)).not.toBe('')
  })
})
