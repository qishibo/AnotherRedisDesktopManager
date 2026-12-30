export default function splitParams(params) {
  if (!params) {
    return [];
  }

  const args = [];
  let current = '';
  let quote = '';
  let inToken = false;

  for (let i = 0; i < params.length; i += 1) {
    const ch = params[i];
    if (quote) {
      if (ch === quote) {
        quote = '';
      } else if (
        ch === '\\'
        && quote === '"'
        && (params[i + 1] === '"' || params[i + 1] === '\\')
      ) {
        i += 1;
        current += params[i];
      } else {
        current += ch;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      inToken = true;
    } else if (/\s/.test(ch)) {
      if (inToken) {
        args.push(current);
        current = '';
        inToken = false;
      }
    } else {
      current += ch;
      inToken = true;
    }
  }

  if (inToken) {
    args.push(current);
  }

  return args;
}
