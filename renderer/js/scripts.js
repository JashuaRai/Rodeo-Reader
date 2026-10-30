// Renaming in PDF JavaScript (document scripts, field actions) when documents
// are combined. Tokens: {t: 'id'|'str'|'num'|'punc'|'skip', v, s, e}. Enough to tell
// identifiers from property names, strings, comments and regex literals.
const KW_BEFORE_REGEX = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);
export function jsTokens(src) {
  const out = [];
  let i = 0, prev = null; // previous significant token
  const n = src.length;
  const push = (t, s) => { const tok = { t, v: src.slice(s, i), s, e: i }; out.push(tok); if (t !== 'skip') prev = tok; };
  while (i < n) {
    const c = src[i], s = i;
    if (/\s/.test(c)) { while (i < n && /\s/.test(src[i])) i++; push('skip', s); continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; push('skip', s); continue; }
    if (c === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i + 2); i = i < 0 ? n : i + 2; push('skip', s); continue; }
    if (c === '"' || c === "'" || c === '`') {
      for (i++; i < n && src[i] !== c; i++) if (src[i] === '\\') i++;
      i++;
      push('str', s);
      continue;
    }
    if (/[A-Za-z_$]/.test(c)) { while (i < n && /[\w$]/.test(src[i])) i++; push('id', s); continue; }
    if (/\d/.test(c) || (c === '.' && /\d/.test(src[i + 1]))) { while (i < n && /[\w.]/.test(src[i])) i++; push('num', s); continue; }
    if (c === '/') {
      const div = prev && (prev.t === 'num' || prev.t === 'str' || (prev.t === 'id' && !KW_BEFORE_REGEX.has(prev.v)) || /^[)\]}]$/.test(prev.v));
      if (!div) {
        let cls = false;
        for (i++; i < n && (src[i] !== '/' || cls) && src[i] !== '\n'; i++) {
          if (src[i] === '\\') i++;
          else if (src[i] === '[') cls = true;
          else if (src[i] === ']') cls = false;
        }
        for (i++; i < n && /\w/.test(src[i]); i++);
        push('str', s);
        continue;
      }
    }
    if (src.startsWith('...', i)) i += 3;
    else if (src.startsWith('?.', i) && !/\d/.test(src[i + 2])) i += 2;
    else i++;
    push('punc', s);
  }
  return out;
}

// Names a script declares at its top level: function f, var/let/const f (each
// declarator), and sloppy globals f = ... at the start of a statement.
export function jsDeclared(src) {
  const toks = jsTokens(src).filter((t) => t.t !== 'skip');
  const names = new Set();
  let depth = 0;
  for (let k = 0; k < toks.length; k++) {
    const t = toks[k], prev = toks[k - 1], next = toks[k + 1];
    if (t.t === 'punc' && '([{'.includes(t.v)) depth++;
    else if (t.t === 'punc' && ')]}'.includes(t.v)) depth--;
    if (depth !== 0 || t.t !== 'id') continue;
    if (t.v === 'function' && next?.t === 'id') names.add(next.v);
    else if (['var', 'let', 'const'].includes(t.v)) {
      // declarators up to the end of the statement at this depth
      let d = 0;
      for (let j = k + 1; j < toks.length; j++) {
        const u = toks[j];
        if (u.t === 'punc' && '([{'.includes(u.v)) d++;
        else if (u.t === 'punc' && ')]}'.includes(u.v)) { if (--d < 0) break; }
        else if (d === 0 && u.t === 'punc' && u.v === ';') break;
        if (d === 0 && u.t === 'id' && (j === k + 1 || (toks[j - 1].t === 'punc' && toks[j - 1].v === ','))) names.add(u.v);
      }
    } else if (next?.t === 'punc' && next.v === '=' && toks[k + 2]?.v !== '=' && (!prev || (prev.t === 'punc' && ';}'.includes(prev.v)))) names.add(t.v);
  }
  return names;
}

// Rename identifiers (map old -> new), leaving property names (after . or ?.),
// object keys ({f: / , f:) and everything in strings, comments, regexes alone.
export function jsRename(src, map) {
  const toks = jsTokens(src);
  const sig = toks.filter((t) => t.t !== 'skip');
  const at = new Map(sig.map((t, k) => [t, k]));
  let out = '';
  for (const t of toks) {
    let v = t.v;
    if (t.t === 'id' && map.has(v)) {
      const k = at.get(t), prev = sig[k - 1], next = sig[k + 1];
      const prop = prev?.t === 'punc' && (prev.v === '.' || prev.v === '?.');
      const key = next?.t === 'punc' && next.v === ':' && prev?.t === 'punc' && (prev.v === '{' || prev.v === ',');
      if (!prop && !key) v = map.get(v);
    }
    out += v;
  }
  return out;
}
