import splitParams from '@/splitParams';

describe('splitParams', () => {
  it('returns [] for empty or whitespace-only input', () => {
    expect(splitParams()).toEqual([]);
    expect(splitParams(null)).toEqual([]);
    expect(splitParams('')).toEqual([]);
    expect(splitParams('   \t\n  ')).toEqual([]);
  });

  it('splits simple space-separated tokens', () => {
    expect(splitParams('--key value --hex 68')).toEqual(['--key', 'value', '--hex', '68']);
  });

  it('treats tabs and newlines as separators', () => {
    expect(splitParams('a\tb\nc\r\nd')).toEqual(['a', 'b', 'c', 'd']);
  });

  it('collapses repeated separators between tokens', () => {
    expect(splitParams('  a   b\t\tc  ')).toEqual(['a', 'b', 'c']);
  });

  it('strips quotes and keeps quoted spaces in a single token', () => {
    expect(splitParams('--value "hello world"')).toEqual(['--value', 'hello world']);
    expect(splitParams("--value 'hello world'")).toEqual(['--value', 'hello world']);
  });

  it('merges adjacent quoted and unquoted parts into one token', () => {
    expect(splitParams('--key="{KEY}"suffix')).toEqual(['--key={KEY}suffix']);
    expect(splitParams('pre"mid"\'post\'')).toEqual(['premidpost']);
    expect(splitParams('--key="a b"="c d"')).toEqual(['--key=a b=c d']);
  });

  it('preserves empty quoted arguments', () => {
    expect(splitParams('""')).toEqual(['']);
    expect(splitParams("''")).toEqual(['']);
    expect(splitParams('a "" b')).toEqual(['a', '', 'b']);
    expect(splitParams('--key="" --value=\'\'')).toEqual(['--key=', '--value=']);
  });

  it('keeps the quote char of the other kind literally', () => {
    expect(splitParams('"a\'b"')).toEqual(["a'b"]);
    expect(splitParams('\'a"b\'')).toEqual(['a"b']);
  });

  it('unescapes \\" and \\\\ inside double quotes', () => {
    expect(splitParams('--a "x \\"y\\" \\\\z"')).toEqual(['--a', 'x "y" \\z']);
    expect(splitParams('--json="{\\"a\\":1}"')).toEqual(['--json={"a":1}']);
  });

  it('leaves other backslashes unchanged inside double quotes', () => {
    expect(splitParams('--path "C:\\new\\{VALUE}"')).toEqual(['--path', 'C:\\new\\{VALUE}']);
    expect(splitParams('--regex "a\\nb"')).toEqual(['--regex', 'a\\nb']);
  });

  it('does not process backslash escapes inside single quotes', () => {
    expect(splitParams("--a 'x\\y'")).toEqual(['--a', 'x\\y']);
    expect(splitParams("--a 'x\\\\y'")).toEqual(['--a', 'x\\\\y']);
  });

  it('preserves backslashes in unquoted tokens', () => {
    expect(splitParams('--path C:\\new\\folder')).toEqual(['--path', 'C:\\new\\folder']);
  });

  it('keeps template placeholders unchanged', () => {
    expect(splitParams('--key {KEY} --value="{VALUE}" {HEX}')).toEqual([
      '--key',
      '{KEY}',
      '--value={VALUE}',
      '{HEX}',
    ]);
  });

  it('supports unicode text inside quotes', () => {
    expect(splitParams('--name "张三" --emoji "🚀"')).toEqual(['--name', '张三', '--emoji', '🚀']);
  });

  it('keeps an unclosed quote as the rest of the token', () => {
    expect(splitParams('--value "hello world')).toEqual(['--value', 'hello world']);
    expect(splitParams("--value 'hello world")).toEqual(['--value', 'hello world']);
  });

  it('keeps a trailing backslash inside an unclosed double quote', () => {
    expect(splitParams('--value "abc\\')).toEqual(['--value', 'abc\\']);
  });

  it('does not execute or expand anything while splitting', () => {
    expect(splitParams('--value "$(touch /tmp/x)" --x `id` --d $HOME'))
      .toEqual(['--value', '$(touch /tmp/x)', '--x', '`id`', '--d', '$HOME']);
  });
});
