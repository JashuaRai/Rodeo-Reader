// Renaming in PDF JavaScript (document scripts, field actions) when documents
// are combined, on acorn's syntax tree. A script that doesn't parse is never
// changed (and the exporter then renames nothing in its document).
import { parse } from '../vendor/acorn.mjs';
import { fullAncestor } from '../vendor/acorn-walk.mjs';

export function jsParse(src) {
  try {
    return parse(src, { ecmaVersion: 'latest', sourceType: 'script', allowReturnOutsideFunction: true, allowHashBang: true });
  } catch {
    return null;
  }
}

// Identifiers bound by a declaration pattern (var {a, b: [c]} = ...).
function patternNames(p, out) {
  if (!p) return out;
  if (p.type === 'Identifier') out.add(p.name);
  else if (p.type === 'ObjectPattern') for (const q of p.properties) patternNames(q.type === 'RestElement' ? q.argument : q.value, out);
  else if (p.type === 'ArrayPattern') for (const q of p.elements) patternNames(q, out);
  else if (p.type === 'RestElement') patternNames(p.argument, out);
  else if (p.type === 'AssignmentPattern') patternNames(p.left, out);
  return out;
}

// Names a script declares at its top level: function and class declarations,
// var/let/const (patterns too), and plain `x = ...` statements assigning a
// name the script declares nowhere (sloppy globals). null if it doesn't parse.
export function jsDeclared(src) {
  const ast = jsParse(src);
  if (!ast) return null;
  const names = new Set();
  const all = new Set(); // declared anywhere, to tell globals from locals
  fullAncestor(ast, (n) => {
    if ((n.type === 'FunctionDeclaration' || n.type === 'ClassDeclaration') && n.id) all.add(n.id.name);
    else if (n.type === 'VariableDeclarator') patternNames(n.id, all);
  });
  for (const st of ast.body) {
    if ((st.type === 'FunctionDeclaration' || st.type === 'ClassDeclaration') && st.id) names.add(st.id.name);
    else if (st.type === 'VariableDeclaration') for (const d of st.declarations) patternNames(d.id, names);
    else if (st.type === 'ExpressionStatement' && st.expression.type === 'AssignmentExpression' && st.expression.operator === '=' && st.expression.left.type === 'Identifier' && !all.has(st.expression.left.name)) names.add(st.expression.left.name);
  }
  return names;
}

// Every word a script contains (also inside strings and comments): names a
// new identifier must keep clear of.
export const jsIdentifiers = (src) => new Set(src.match(/[A-Za-z_$][\w$]*/g) || []);

// Rewrite a script for a renamed document: identifier references in `names`
// (old -> new; every Identifier the walker reaches, which never includes
// non-computed member properties, object/class keys or labels; a {shorthand}
// property becomes {name: newName} so its key stays), and field names in the
// string arguments of getField(...) and the field lists of
// AFSimple_Calculate(...) by `fields` (a function returning the new text of
// a string, or null to leave it). Unparseable scripts come back unchanged.
export function jsRewrite(src, names, fields) {
  const ast = jsParse(src);
  if (!ast) return src;
  // identifiers that are a shorthand property's value ({f}, {f = 1}), in
  // object literals and patterns alike (the walker skips pattern properties)
  const short = new Set();
  const each = (n) => {
    if (!n || typeof n.type !== 'string') return;
    if (n.type === 'Property' && n.shorthand) short.add(n.value.type === 'AssignmentPattern' ? n.value.left : n.value);
    for (const v of Object.values(n)) {
      if (Array.isArray(v)) v.forEach(each);
      else if (v && typeof v === 'object' && typeof v.type === 'string') each(v);
    }
  };
  each(ast);
  const edits = new Map();
  const literal = (n) => {
    if (n?.type === 'Literal' && typeof n.value === 'string') {
      const r = fields(n.value);
      if (r != null) {
        const q = n.raw[0];
        edits.set(n.start, { end: n.end, text: q + r.replace(/\\/g, '\\\\').replaceAll(q, '\\' + q) + q });
      }
    } else if (n?.type === 'ArrayExpression' || (n?.type === 'NewExpression' && n.callee.type === 'Identifier' && n.callee.name === 'Array')) (n.elements || n.arguments).forEach(literal);
  };
  fullAncestor(ast, (n) => {
    if (n.type === 'Identifier' && names.has(n.name)) edits.set(n.start, { end: n.end, text: short.has(n) ? `${n.name}: ${names.get(n.name)}` : names.get(n.name) });
    else if (n.type === 'CallExpression' && fields) {
      const c = n.callee, fn = c.type === 'Identifier' ? c.name : c.type === 'MemberExpression' && !c.computed ? c.property.name : null;
      if (fn === 'getField') literal(n.arguments[0]);
      else if (fn === 'AFSimple_Calculate') n.arguments.slice(1).forEach(literal); // the first is the operation ("SUM")
    }
  });
  let out = src;
  for (const [start, { end, text }] of [...edits].sort((a, b) => b[0] - a[0])) out = out.slice(0, start) + text + out.slice(end);
  return out;
}

// Rename identifier references only (see jsRewrite).
export const jsRename = (src, map) => jsRewrite(src, map, null);
