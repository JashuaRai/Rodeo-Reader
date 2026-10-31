// Renaming in PDF JavaScript (document scripts, field actions) when documents
// are combined: acorn's syntax tree plus a small scope resolver, so only
// names that resolve to the script's global scope are renamed, and only in
// scripts written in a plain subset (see outsideSubset). A script that
// doesn't parse is never changed.
import { parse } from '../vendor/acorn.mjs';

export function jsParse(src) {
  try {
    return parse(src, { ecmaVersion: 'latest', sourceType: 'script', allowReturnOutsideFunction: true, allowHashBang: true });
  } catch {
    return null;
  }
}

const isFn = (n) => n.type === 'FunctionDeclaration' || n.type === 'FunctionExpression' || n.type === 'ArrowFunctionExpression';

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

// Child nodes of `n`, in source order.
function children(n) {
  const out = [];
  for (const [k, v] of Object.entries(n)) {
    if (k === 'type' || k === 'start' || k === 'end') continue;
    if (Array.isArray(v)) for (const c of v) c && typeof c.type === 'string' && out.push(c);
    else if (v && typeof v === 'object' && typeof v.type === 'string') out.push(v);
  }
  return out.sort((a, b) => a.start - b.start);
}

// Names a function scope binds: var declarations anywhere in its body (not in
// nested functions) and function declarations in its blocks (sloppy-mode
// Annex B makes those function-scoped too).
function hoisted(body, out = new Set()) {
  const visit = (n) => {
    if (n.type === 'VariableDeclaration' && n.kind === 'var') for (const d of n.declarations) patternNames(d.id, out);
    if (n.type === 'FunctionDeclaration') {
      if (n.id) out.add(n.id.name);
      return;
    }
    if (isFn(n) || n.type === 'ClassDeclaration' || n.type === 'ClassExpression') return;
    children(n).forEach(visit);
  };
  (Array.isArray(body) ? body : [body]).forEach(visit);
  return out;
}

// let / const / class declared directly in a statement list.
function lexical(stmts, out = new Set()) {
  for (const s of stmts) {
    if (s.type === 'VariableDeclaration' && s.kind !== 'var') for (const d of s.declarations) patternNames(d.id, out);
    else if (s.type === 'ClassDeclaration' && s.id) out.add(s.id.name);
  }
  return out;
}

// Walk a parsed script: `visit(identifierNode, isGlobal, isWrite)` for every
// identifier that names a variable (not property names, keys, labels), with
// whether it resolves to the global scope. Also reports what makes renaming
// unsafe: eval / Function / with (`dynamic`), and `this.name` (`thisProps`).
function walkScopes(ast, visit) {
  const info = { dynamic: false, thisProps: new Set() };
  const resolves = (scopes, name) => scopes.some((s) => s.has(name));
  const ident = (n, scopes, write = false) => visit(n, !resolves(scopes, n.name), write);
  const walk = (n, scopes) => {
    if (!n) return;
    switch (n.type) {
      case 'Identifier':
        return ident(n, scopes);
      case 'FunctionDeclaration':
      case 'FunctionExpression':
      case 'ArrowFunctionExpression': {
        if (n.type === 'FunctionDeclaration' && n.id) ident(n.id, scopes, true);
        const names = new Set();
        if (n.type === 'FunctionExpression' && n.id) names.add(n.id.name);
        if (n.type !== 'ArrowFunctionExpression') names.add('arguments');
        for (const p of n.params) patternNames(p, names);
        if (n.body.type === 'BlockStatement') {
          hoisted(n.body.body, names);
          lexical(n.body.body, names);
        }
        const inner = [names, ...scopes];
        if (n.id && n.type === 'FunctionExpression') ident(n.id, inner, true);
        for (const p of n.params) walk(p, inner);
        if (n.body.type === 'BlockStatement') n.body.body.forEach((s) => walk(s, inner));
        else walk(n.body, inner);
        return;
      }
      case 'ClassDeclaration':
      case 'ClassExpression': {
        if (n.type === 'ClassDeclaration' && n.id) ident(n.id, scopes, true);
        const inner = n.type === 'ClassExpression' && n.id ? [new Set([n.id.name]), ...scopes] : scopes;
        if (n.type === 'ClassExpression' && n.id) ident(n.id, inner, true);
        walk(n.superClass, inner);
        for (const m of n.body.body) {
          if (m.computed) walk(m.key, inner);
          if (m.type === 'StaticBlock') m.body.forEach((s) => walk(s, inner));
          else walk(m.value, inner);
        }
        return;
      }
      case 'BlockStatement':
        return n.body.forEach((s) => walk(s, [lexical(n.body), ...scopes]));
      case 'SwitchStatement': {
        walk(n.discriminant, scopes);
        const inner = [lexical(n.cases.flatMap((c) => c.consequent)), ...scopes];
        for (const c of n.cases) {
          walk(c.test, inner);
          c.consequent.forEach((s) => walk(s, inner));
        }
        return;
      }
      case 'ForStatement':
      case 'ForInStatement':
      case 'ForOfStatement': {
        const init = n.init || n.left;
        const inner = init?.type === 'VariableDeclaration' && init.kind !== 'var' ? [lexical([init]), ...scopes] : scopes;
        for (const c of children(n)) walk(c, inner);
        return;
      }
      case 'CatchClause': {
        const inner = [patternNames(n.param, new Set()), ...scopes];
        walk(n.param, inner);
        return walk(n.body, inner);
      }
      case 'MemberExpression':
        walk(n.object, scopes);
        if (n.computed) walk(n.property, scopes);
        else if (n.object.type === 'ThisExpression') info.thisProps.add(n.property.name);
        return;
      case 'Property':
      case 'PropertyDefinition':
      case 'MethodDefinition':
        if (n.computed) walk(n.key, scopes);
        return walk(n.value, scopes);
      case 'LabeledStatement':
        return walk(n.body, scopes);
      case 'BreakStatement':
      case 'ContinueStatement':
      case 'MetaProperty':
        return;
      case 'WithStatement':
        info.dynamic = true;
        break;
      case 'AssignmentExpression':
        if (n.left.type === 'Identifier') {
          ident(n.left, scopes, true);
          return walk(n.right, scopes);
        }
        break;
      case 'CallExpression':
      case 'NewExpression':
        if (n.callee.type === 'Identifier' && (n.callee.name === 'eval' || n.callee.name === 'Function') && !resolves(scopes, n.callee.name)) info.dynamic = true;
        break;
    }
    for (const c of children(n)) walk(c, scopes);
  };
  ast.body.forEach((s) => walk(s, []));
  return info;
}

// Renaming is only attempted in scripts written in a plain subset, where the
// scope resolver below is known to be right. Returns why `ast` is outside it
// (the first reason found), or ''.
function outsideSubset(ast) {
  let why = '';
  const no = (r) => (why ||= r);
  const plainParams = (fn) => fn.params.every((p) => p.type === 'Identifier');
  const visit = (n) => {
    if (why) return;
    switch (n.type) {
      case 'ExpressionStatement':
        if (n.directive === 'use strict') no('strict mode');
        break;
      case 'FunctionDeclaration':
      case 'FunctionExpression':
      case 'ArrowFunctionExpression':
        if (!plainParams(n)) no('default, destructured or rest parameters');
        break;
      case 'VariableDeclarator':
        if (n.id.type !== 'Identifier') no('destructuring');
        break;
      case 'AssignmentExpression':
        if (n.left.type !== 'Identifier' && n.left.type !== 'MemberExpression') no('destructuring');
        break;
      case 'ForInStatement':
      case 'ForOfStatement':
        if (n.left.type !== 'VariableDeclaration') no('a for-in/of loop without a declaration');
        break;
      case 'MemberExpression':
        if (n.object.type === 'ThisExpression' && n.computed) no('this[...]');
        break;
      case 'Identifier':
        if (n.name === 'eval' || n.name === 'Function') no(n.name);
        break;
      case 'WithStatement':
        no('with');
        break;
      case 'Property':
        if (n.kind !== 'init') no('getters or setters');
        break;
      case 'ClassDeclaration':
      case 'ClassExpression':
        no('classes');
        break;
    }
    children(n).forEach(visit);
  };
  visit(ast);
  return why;
}

// What a script means for combining documents: the names it declares in the
// global scope (var anywhere outside functions, function declarations at the
// top level or in its blocks, top-level let/const, and assignments to names
// nothing declares), `this.name`s it reads, and `unsafe`: why renaming in it
// isn't attempted (outside the plain subset), or ''. null if the script
// doesn't parse.
export function jsAnalyze(src) {
  const ast = jsParse(src);
  if (!ast) return null;
  const declared = hoisted(ast.body);
  lexical(ast.body, declared);
  const info = walkScopes(ast, (n, global, write) => {
    if (global && write) declared.add(n.name);
  });
  // names a destructuring assignment or a bare for-in/of target may create
  // (counted even where they might be locals: a false clash only means no renames)
  const targets = (n) => {
    if (n.type === 'AssignmentExpression' && n.left.type !== 'Identifier' && n.left.type !== 'MemberExpression') patternNames(n.left, declared);
    if ((n.type === 'ForInStatement' || n.type === 'ForOfStatement') && n.left.type !== 'VariableDeclaration') patternNames(n.left, declared);
    children(n).forEach(targets);
  };
  targets(ast);
  return { declared, thisProps: info.thisProps, unsafe: outsideSubset(ast) || (info.dynamic ? 'eval, Function or with' : '') };
}

// Every word a script contains (also inside strings and comments): names a
// new identifier must keep clear of.
export const jsIdentifiers = (src) => new Set(src.match(/[A-Za-z_$][\w$]*/g) || []);

// Rewrite a script for a renamed document: identifiers that resolve to the
// global scope and are in `names` (old -> new; a {shorthand} property becomes
// {name: newName} so its key stays), and field names in the string arguments
// of getField(...) and the field lists of AFSimple_Calculate(...) by `fields`
// (a function returning the new text of a string, or null to leave it).
// Unparseable scripts come back unchanged.
export function jsRewrite(src, names, fields) {
  const ast = jsParse(src);
  if (!ast) return src;
  // identifiers that are a shorthand property's value ({f}, {f = 1})
  const short = new Set();
  const each = (n) => {
    if (n.type === 'Property' && n.shorthand) short.add(n.value.type === 'AssignmentPattern' ? n.value.left : n.value);
    children(n).forEach(each);
  };
  each(ast);
  const edits = new Map();
  walkScopes(ast, (n, global) => {
    if (global && names.has(n.name)) edits.set(n.start, { end: n.end, text: short.has(n) ? `${n.name}: ${names.get(n.name)}` : names.get(n.name) });
  });
  if (fields) {
    const literal = (n) => {
      if (n?.type === 'Literal' && typeof n.value === 'string') {
        const r = fields(n.value);
        if (r != null) {
          const q = n.raw[0];
          edits.set(n.start, { end: n.end, text: q + r.replace(/\\/g, '\\\\').replaceAll(q, '\\' + q) + q });
        }
      } else if (n?.type === 'ArrayExpression' || (n?.type === 'NewExpression' && n.callee.type === 'Identifier' && n.callee.name === 'Array')) (n.elements || n.arguments).forEach(literal);
    };
    const calls = (n) => {
      if (n.type === 'CallExpression') {
        const c = n.callee, fn = c.type === 'Identifier' ? c.name : c.type === 'MemberExpression' && !c.computed ? c.property.name : null;
        if (fn === 'getField') literal(n.arguments[0]);
        else if (fn === 'AFSimple_Calculate') n.arguments.slice(1).forEach(literal); // the first is the operation ("SUM")
      }
      children(n).forEach(calls);
    };
    calls(ast);
  }
  let out = src;
  for (const [start, { end, text }] of [...edits].sort((a, b) => b[0] - a[0])) out = out.slice(0, start) + text + out.slice(end);
  return out;
}

// Rename identifier references only (see jsRewrite).
export const jsRename = (src, map) => jsRewrite(src, map, null);
