// Renaming in PDF JavaScript (document scripts, field actions) when documents
// are combined. Tokens: {t: 'id'|'str'|'num'|'punc'|'skip', v}, covering the
// source text exactly; ids carry `prop` when they name a property (after . or
// ?., object keys, methods, class members) and `short` for {shorthand}.
const KW_BEFORE_REGEX = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);
const CONTROL = new Set(['if', 'while', 'for', 'with']);
const BLOCK_AFTER = new Set(['else', 'do', 'try', 'finally']);
const MEMBER_PREFIX = new Set(['get', 'set', 'static', 'async']);

function lex(src, i, out, inExpr) {
  const n = src.length;
  const sig = () => { for (let k = out.length - 1; k >= 0; k--) if (out[k].t !== 'skip') return out[k]; return null; };
  // open (, [ and {: 'ctrl' (an if/while/for/with header), 'paren', 'bracket',
  // 'obj' (object literal), 'block', 'class' (class body)
  const nest = [];
  let classNext = false; // the next { opens a class body
  const push = (t, s, extra) => out.push({ t, v: src.slice(s, i), ...extra });
  while (i < n) {
    const c = src[i], s = i;
    if (inExpr && c === '}' && !nest.length) return i; // end of a template ${...}
    if (/\s/.test(c)) { while (i < n && /\s/.test(src[i])) i++; push('skip', s); continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; push('skip', s); continue; }
    if (c === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i + 2); i = i < 0 ? n : i + 2; push('skip', s); continue; }
    if (c === '"' || c === "'") {
      for (i++; i < n && src[i] !== c; i++) if (src[i] === '\\') i++;
      i++;
      push('str', s);
      continue;
    }
    if (c === '`') {
      // template: text pieces are strings, ${...} is code
      let p = i++;
      for (; i < n && src[i] !== '`'; i++) {
        if (src[i] === '\\') i++;
        else if (src[i] === '$' && src[i + 1] === '{') {
          i += 2;
          out.push({ t: 'str', v: src.slice(p, i) });
          i = lex(src, i, out, true);
          p = i;
        }
      }
      i++;
      out.push({ t: 'str', v: src.slice(p, i) });
      continue;
    }
    if (/[A-Za-z_$]/.test(c)) {
      while (i < n && /[\w$]/.test(src[i])) i++;
      const v = src.slice(s, i), prev = sig();
      const extra = {};
      if (prev?.t === 'punc' && (prev.v === '.' || prev.v === '?.')) extra.prop = true;
      const ctx = nest[nest.length - 1];
      const memberStart = prev && ((prev.t === 'punc' && (prev.v === '{' || prev.v === ',' || (ctx === 'class' && (prev.v === ';' || prev.v === '}')))) || (prev.t === 'id' && prev.memberPrefix));
      if ((ctx === 'obj' || ctx === 'class') && memberStart) {
        let j = i;
        while (j < n && /\s/.test(src[j])) j++;
        const next = src[j];
        if (MEMBER_PREFIX.has(v) && /[A-Za-z_$[*]/.test(next || '')) extra.memberPrefix = true;
        else if (next === ':' || next === '(' || (ctx === 'class' && (next === '=' || next === ';'))) extra.prop = true;
        else if (ctx === 'obj' && (next === ',' || next === '}')) extra.short = true;
        else if (prev.t === 'id' && prev.memberPrefix) extra.prop = true;
      }
      if (v === 'class') classNext = true;
      push('id', s, extra);
      continue;
    }
    if (/\d/.test(c) || (c === '.' && /\d/.test(src[i + 1]))) { while (i < n && /[\w.]/.test(src[i])) i++; push('num', s); continue; }
    if (c === '/') {
      const prev = sig();
      const div = prev && (prev.t === 'num' || prev.t === 'str' || (prev.t === 'id' && !KW_BEFORE_REGEX.has(prev.v)) || ((prev.v === ')' && !prev.control) || prev.v === ']' || prev.v === '}'));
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
    else if (src.startsWith('=>', i)) i += 2;
    else i++;
    const v = src.slice(s, i), prev = sig();
    const extra = {};
    if (v === '(') nest.push(prev?.t === 'id' && CONTROL.has(prev.v) ? 'ctrl' : 'paren');
    else if (v === ')') extra.control = nest.pop() === 'ctrl';
    else if (v === '[') nest.push('bracket');
    else if (v === ']') nest.pop();
    else if (v === '{') {
      // object literal where an expression can start, else a block (or class body)
      const expr = !prev || (prev.t === 'punc' && /^(\(|,|=|:|\[|\?|&&|\|\||!|\+|-|\*|%|<|>|\.\.\.)$/.test(prev.v)) || (prev.t === 'id' && (prev.v === 'return' || prev.v === 'typeof' || prev.v === 'case'));
      nest.push(classNext ? 'class' : expr && !(prev?.t === 'id' && BLOCK_AFTER.has(prev.v)) ? 'obj' : 'block');
      classNext = false;
    } else if (v === '}') nest.pop();
    push('punc', s, extra);
  }
  return i;
}

export function jsTokens(src) {
  const out = [];
  lex(src, 0, out, false);
  return out;
}

// Names a script declares at its top level: function f, class f, var/let/const f (each
// declarator), and sloppy globals f = ... at the start of a statement.
export function jsDeclared(src) {
  const toks = jsTokens(src).filter((t) => t.t !== 'skip');
  const names = new Set();
  let depth = 0;
  for (let k = 0; k < toks.length; k++) {
    const t = toks[k], prev = toks[k - 1], next = toks[k + 1];
    if (t.t === 'punc' && '([{'.includes(t.v) && t.v.length === 1) depth++;
    else if (t.t === 'punc' && ')]}'.includes(t.v) && t.v.length === 1) depth--;
    if (depth !== 0 || t.t !== 'id' || t.prop) continue;
    if ((t.v === 'function' || t.v === 'class') && next?.t === 'id') names.add(next.v);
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
    } else if (next?.t === 'punc' && next.v === '=' && (!prev || (prev.t === 'punc' && ';}'.includes(prev.v)))) names.add(t.v);
  }
  return names;
}

// Every identifier a script uses (to keep new names clear of them).
export const jsIdentifiers = (src) => new Set(jsTokens(src).filter((t) => t.t === 'id').map((t) => t.v));

// Rename identifiers (map old -> new). Property names stay; a {shorthand}
// becomes {name: newName} so the object keeps its key.
export function jsRename(src, map) {
  return jsTokens(src)
    .map((t) => (t.t !== 'id' || t.prop || t.memberPrefix || !map.has(t.v) ? t.v : t.short ? `${t.v}: ${map.get(t.v)}` : map.get(t.v)))
    .join('');
}
