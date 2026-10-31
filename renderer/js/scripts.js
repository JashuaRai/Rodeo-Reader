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
// whether it resolves to the global scope and whether it is `held`. Also reports what makes renaming
// unsafe: eval / Function / with (`dynamic`), and what a renamed global could
// be reached by without being named: `x.name` and `x["name"]` lookups
// (`members`: [x, name]), `x[key]` lookups whose key isn't a string or number
// literal (`dynKeys`: x, any name), every word in strings (`words`), and the
// calls it makes (`calls`: [node, whether a plain-name callee is global]),
// with `banned`: the first name it uses that can make or reach code or
// prototypes (see BANNED), and `caught`: a caught error is read. Held
// identifiers are only an object to look into or a function to call;
// `visit` also gets whether one is the callee of a direct call.
function walkScopes(ast, visit) {
  const info = { dynamic: false, members: [], dynKeys: [], words: new Set(), calls: [], banned: '', caught: false, held: new Set(), callees: new Set() };
  const ban = (what) => (info.banned ||= what);
  const words = (t) => t && wordsOf(t).forEach((w) => info.words.add(w));
  const resolves = (scopes, name) => scopes.some((s) => s.has(name));
  const ident = (n, scopes, write = false) => {
    const s = scopes.find((x) => x.has(n.name));
    if (s?.caught && !write) info.caught = true;
    visit(n, !s, write, info.held.has(n), info.callees.has(n));
  };
  const walk = (n, scopes) => {
    if (!n) return;
    switch (n.type) {
      case 'Identifier':
        if (BANNED_GLOBALS.has(n.name) && !resolves(scopes, n.name)) ban(n.name);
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
        const inner = [Object.assign(patternNames(n.param, new Set()), { caught: true }), ...scopes];
        if (n.param?.type === 'Identifier') ident(n.param, inner, true);
        else walk(n.param, inner);
        return walk(n.body, inner);
      }
      case 'MemberExpression': {
        info.held.add(n.object);
        walk(n.object, scopes);
        if (n.computed) walk(n.property, scopes);
        const name = !n.computed ? n.property.name : typeof n.property.value === 'string' ? n.property.value : null;
        if (name != null) info.members.push([n.object, name]);
        else if (typeof n.property.value !== 'number') info.dynKeys.push(n.object);
        if (BANNED_PROPS.has(name)) ban(`.${name}`);
        // app only for app.alert and app.beep
        if (n.object.type === 'Identifier' && n.object.name === 'app' && !resolves(scopes, 'app') && !APP_CALLS.has(name)) ban(`app.${name ?? '[...]'}`);
        return;
      }
      case 'Literal':
        if (typeof n.value === 'string') words(n.value);
        return;
      case 'TemplateElement':
        return words(n.value.cooked ?? n.value.raw);
      case 'Property':
      case 'PropertyDefinition':
      case 'MethodDefinition':
        if (n.computed) walk(n.key, scopes);
        else if (BANNED_PROPS.has(n.key.name ?? n.key.value)) ban(`${n.key.name ?? n.key.value}:`);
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
      case 'VariableDeclarator':
        if (n.id.type === 'Identifier') {
          ident(n.id, scopes, true);
          return walk(n.init, scopes);
        }
        break;
      case 'AssignmentExpression':
        if (n.left.type === 'Identifier') {
          ident(n.left, scopes, n.operator === '='); // (f += x reads f too)
          return walk(n.right, scopes);
        }
        break;
      case 'TaggedTemplateExpression':
        ban('a tagged template');
        break;
      case 'CallExpression':
      case 'NewExpression':
        info.held.add(n.callee);
        if (n.type === 'CallExpression') info.callees.add(n.callee);
        info.calls.push([n, n.callee.type === 'Identifier' && !resolves(scopes, n.callee.name)]);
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
function outsideSubset(ast, src, okField = new Set(), okArray = new Set()) {
  let why = '';
  const no = (r) => (why ||= r);
  const plainParams = (fn) => fn.params.every((p) => p.type === 'Identifier');
  const looked = new Set(); // `this` nodes of this.name
  const bound = new Set(); // function expressions bound straight to a name
  const statements = new Set(); // assignments that are a whole statement
  const calls = new Set(); // this.m / event.target.m of a field method call
  const isTarget = (n) => n.type === 'MemberExpression' && !n.computed && n.object.type === 'Identifier' && n.object.name === 'event' && (n.property.name === 'target' || n.property.name === 'source');
  const visit = (n) => {
    if (why) return;
    switch (n.type) {
      case 'ExpressionStatement':
        if (n.directive === 'use strict') no('strict mode');
        if (n.expression.type === 'AssignmentExpression') statements.add(n.expression);
        break;
      case 'FunctionDeclaration':
      case 'FunctionExpression':
      case 'ArrowFunctionExpression':
        if (!plainParams(n)) no('default, destructured or rest parameters');
        // anywhere else a function is a value something can read (its source
        // shows the renamed names): only `var g = function` and the statement
        // `g = function…;` (an assignment's result is the function too)
        if (n.type !== 'FunctionDeclaration' && !bound.has(n)) no('a function that is not bound to a name');
        break;
      case 'VariableDeclarator':
        if (n.id.type !== 'Identifier') no('destructuring');
        else if (n.init && isFn(n.init)) bound.add(n.init);
        else if (n.init && fieldCall(n.init)) okField.add(n.init); // (a field only straight from getField: var y = x is an alias)
        else if (n.init && arrayCall(n.init)) okArray.add(n.init);
        break;
      case 'AssignmentExpression':
        if (n.left.type !== 'Identifier' && n.left.type !== 'MemberExpression') no('destructuring');
        else if (n.left.type === 'Identifier' && n.operator === '=' && statements.has(n)) isFn(n.right) ? bound.add(n.right) : fieldCall(n.right) ? okField.add(n.right) : arrayCall(n.right) && okArray.add(n.right);
        // a field's look and state may be set (field.hidden = true): writing reads nothing
        if (n.left.type === 'MemberExpression' && !n.left.computed && n.operator === '=' && FIELD_WRITES.has(n.left.property.name)) okField.add(n.left.object);
        break;
      case 'ForInStatement':
        no('for-in'); // (it lists the document's names)
        break;
      case 'ForOfStatement':
        if (n.left.type !== 'VariableDeclaration') no('a for-in/of loop without a declaration');
        break;
      case 'BinaryExpression':
        if (n.operator === 'in') no('the in operator'); // (it tests the document's names)
        break;
      case 'UnaryExpression':
        if (n.operator === 'delete') no('delete');
        break;
      case 'SpreadElement':
      case 'RestElement':
        no('spread or rest'); // (...doc copies the document's properties)
        break;
      case 'CallExpression':
        if (n.callee.type === 'MemberExpression' && !n.callee.computed && DOC_METHODS.has(n.callee.property.name)) calls.add(n.callee), calls.add(n.callee.object), okField.add(n.callee.object);
        // a field (getField(...), getArray(...)) only for its value, a field
        // method, or bound whole to a name: its .doc and the rest can reach
        // the document
        if (fieldCall(n) && !okField.has(n)) no('a field used other than for its value or a field method');
        // an array of fields only to take an element or its length
        if (arrayCall(n) && !okArray.has(n)) no('a field array used other than for an element or its length');
        no(fieldNamesIssue(n));
        break;
      case 'MemberExpression':
        if (!n.computed && (n.property.name === 'value' || n.property.name === 'valueAsString')) okField.add(n.object);
        if (n.computed || n.property.name === 'length') okArray.add(n.object);
        if (n.computed && arrayCall(n.object) && !okField.has(n)) no('a field used other than for its value or a field method');
        if (n.computed && n.object.type === 'Identifier' && n.object.name === 'event') no('event[...]');
        // the document (this, event.target) only to call a field method on:
        // anything else on it can be a global, a function among them
        if (n.object.type === 'ThisExpression') n.computed ? no('this[...]') : calls.has(n) ? looked.add(n.object) : no('this.name other than a field method call');
        else if (isTarget(n) && !calls.has(n)) no(`event.${n.property.name} other than a field method call`);
        // the rest of event only for values that name nothing renamed
        // (event.targetName is the field's name)
        else if (!n.computed && n.object.type === 'Identifier' && n.object.name === 'event' && !isTarget(n) && !EVENT_PROPS.has(n.property.name)) no(`event.${n.property.name}`);
        break;
      case 'ThisExpression':
        // `this` as a value can be the global object under another name
        if (!looked.has(n)) no('this as a value');
        break;
      case 'CatchClause':
        if (n.param && n.param.type !== 'Identifier') no('destructuring');
        break;
      case 'Identifier':
        if (n.name === 'eval' || n.name === 'Function') no(n.name);
        // (f\u005f2 is f_2: an escape can hide a name from a scan of the text)
        if (src.slice(n.start, n.end).includes('\\')) no('an escaped identifier');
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
// nothing declares), `props`: names a global could be reached by without an
// identifier (x.name, strings of a script that passes code as strings; `via`:
// [x, name] for a variable x, see below), `dynKey`: an x[key] with a computed
// key on something other than a variable (`dynVia`: those variables),
// and `unsafe`: why renaming in it
// isn't attempted (outside the plain subset), or ''. null if the script
// doesn't parse.
export function jsAnalyze(src) {
  const ast = jsParse(src);
  if (!ast) return null;
  const declared = hoisted(ast.body);
  lexical(ast.body, declared);
  const declaredBy = new Set(declared); // (before assignments to undeclared names join it)
  let alias = '';
  const values = new Set(); // names read (in any scope) other than as a direct callee
  const reads = [], globalReads = new Set(); // (globals read: the caller finds those nothing in the document declares)
  const info = walkScopes(ast, (n, global, write, held, callee) => {
    if (global && write) declared.add(n.name);
    if (!write && !callee) values.add(n.name);
    if (!write) reads.push(n);
    if (global && !write) globalReads.add(n.name);
    // the global object by another name, or a viewer object passed around
    // as a value (a document's own properties are reachable from those)
    if (global && !alias && (GLOBAL_ALIASES.has(n.name) || (VIEWER_OBJECTS.has(n.name) && !held && !write))) alias = n.name;
  });
  // names a destructuring assignment or a bare for-in/of target may create
  // (counted even where they might be locals: a false clash only means no renames)
  const targets = (n) => {
    if (n.type === 'AssignmentExpression' && n.left.type !== 'Identifier' && n.left.type !== 'MemberExpression') patternNames(n.left, declared);
    if ((n.type === 'ForInStatement' || n.type === 'ForOfStatement') && n.left.type !== 'VariableDeclaration') patternNames(n.left, declared);
    children(n).forEach(targets);
  };
  targets(ast);
  const okField = new Set(), okArray = new Set(); // where a field / field array may be: see outsideSubset
  const unsafe = outsideSubset(ast, src, okField, okArray) || (info.dynamic ? 'eval, Function or with' : '') || (alias && `${alias} as a value`) || info.banned;
  // `x.name` can reach a global under its own name when x may be a document
  // (this, event.target, a field's doc, a parameter...): every x except a
  // variable only ever set to a literal, object or function (`plain`; the
  // caller checks that against all of a document's scripts, `via`)
  const set = new Set(), opaque = new Set();
  // what each name is ever set to: 'fn' (a function), 'field' (a
  // getField(...) result) or 'other' (also parameters)
  const assigns = new Map();
  const put = (name, kind) => assigns.set(name, (assigns.get(name) || new Set()).add(kind));
  const kindOf = (e) => (isFn(e) ? 'fn' : fieldCall(e) ? 'field' : arrayCall(e) ? 'array' : 'other');
  const aliases = []; // [name, name it is set from]
  const aliasOf = (to, e) => e?.type === 'Identifier' && aliases.push([to, e.name]);
  const bound = new Set(); // every name it binds, in any scope, initialized or not
  const vars = (n) => {
    if (n.type === 'VariableDeclarator') patternNames(n.id, bound);
    if ((n.type === 'FunctionDeclaration' || n.type === 'FunctionExpression' || n.type === 'ClassDeclaration' || n.type === 'ClassExpression') && n.id) bound.add(n.id.name);
    if (n.type === 'CatchClause') patternNames(n.param, bound);
    if (isFn(n)) n.params.forEach((q) => patternNames(q, bound));
    if (n.type === 'VariableDeclarator' && n.id.type === 'Identifier') aliasOf(n.id.name, n.init);
    if (n.type === 'AssignmentExpression' && n.left.type === 'Identifier') aliasOf(n.left.name, n.right);
    if (n.type === 'VariableDeclarator') patternNames(n.id, set), n.init && !plainValue(n.init) && patternNames(n.id, opaque), n.init && n.id.type === 'Identifier' && put(n.id.name, kindOf(n.init));
    else if (n.type === 'AssignmentExpression' && (n.operator !== '=' || !plainValue(n.right))) patternNames(n.left, opaque);
    else if (n.type === 'FunctionDeclaration' && n.id) set.add(n.id.name), put(n.id.name, 'fn');
    else if (n.type === 'CatchClause') patternNames(n.param, opaque), patternNames(n.param, new Set()).forEach((v) => put(v, 'other'));
    else if ((n.type === 'ForInStatement' || n.type === 'ForOfStatement') && n.left.type === 'VariableDeclaration') n.left.declarations.forEach((d) => (patternNames(d.id, opaque), patternNames(d.id, new Set()).forEach((v) => put(v, 'other'))));
    if (n.type === 'AssignmentExpression' && n.left.type === 'Identifier') put(n.left.name, n.operator === '=' ? kindOf(n.right) : 'other');
    if (n.type === 'UpdateExpression' && n.argument.type === 'Identifier') put(n.argument.name, 'other');
    if (isFn(n)) n.params.forEach((q) => (patternNames(q, opaque), patternNames(q, new Set()).forEach((v) => put(v, 'other'))));
    if (n.type === 'FunctionExpression' && n.id) put(n.id.name, 'fn');
    children(n).forEach(vars);
  };
  vars(ast);
  const props = new Set(), via = [], dynVia = [];
  for (const [x, name] of info.members) x.type === 'Identifier' ? via.push([x.name, name]) : plainValue(x) || props.add(name);
  // x[key] with a computed key can reach any name, the same way
  let dynKey = false;
  for (const x of info.dynKeys) x.type === 'Identifier' ? dynVia.push(x.name) : plainValue(x) || arrayCall(x) || (dynKey = true);
  // calls: only to callees on the allow-list (see callNeeds)
  const needs = { fn: new Set(), field: new Set(), array: new Set(), value: new Set() };
  let badCall = '';
  for (const [c, global] of info.calls) {
    const r = callNeeds(c, global);
    if (typeof r === 'string') badCall ||= r;
    else for (const [k, v] of r) needs[k].add(v);
  }
  // names read where a field may not be (a name that ever holds one is checked)
  const fieldUses = new Set(reads.filter((n) => !okField.has(n)).map((n) => n.name));
  // ... and where a field array may not be, or an element of one is misused
  const arrayUses = new Set(reads.filter((n) => !okArray.has(n)).map((n) => n.name));
  const elems = (n) => {
    if (n.type === 'MemberExpression' && n.computed && n.object.type === 'Identifier' && !okField.has(n)) arrayUses.add(n.object.name);
    children(n).forEach(elems);
  };
  elems(ast);
  for (const f of declared) bound.add(f); // (and assignments to undeclared names)
  // Global names whose declaration can leave the viewer's own value in place
  // (a var keeps a host property of that name until it is assigned), so
  // renaming it can show a different value: unsafe unless every declaration
  // of it is a top-level function, a top-level let/const, or a top-level var
  // with a constant value (see constant) after nothing but such declarations
  // and functions, so nothing in the script runs or throws before it.
  // `varDecl`: names that rest on such a var (where it may be, and who may
  // read it, the caller decides). `triggers`: the script can start field
  // calculations or other scripts (calculateNow, a field method, a field or
  // event.value write, AF* formatting, app...).
  const unsafeDecl = new Set([...declared].filter((f) => !declaredBy.has(f))), varDecl = new Set();
  const nodesOf = (n, out = []) => (out.push(n), children(n).forEach((c) => nodesOf(c, out)), out);
  const nested = (n) => {
    if (n.type === 'FunctionDeclaration') return unsafeDecl.add(n.id.name); // (in a block: Annex B, a var until the block runs)
    if (isFn(n)) return;
    if (n.type === 'VariableDeclaration' && n.kind === 'var') n.declarations.forEach((d) => patternNames(d.id, unsafeDecl));
    children(n).forEach(nested);
  };
  let quiet = true; // nothing so far can run code or throw
  for (const st of ast.body) {
    if (st.type === 'FunctionDeclaration' || st.type === 'EmptyStatement') continue;
    if (st.type === 'VariableDeclaration') {
      for (const d of st.declarations) {
        const still = !d.init || constant(d.init);
        if (st.kind === 'var') (quiet && d.init && constant(d.init) ? varDecl : unsafeDecl).add(d.id.name);
        if (!still) quiet = false;
        if (d.init) nested(d.init);
      }
      continue;
    }
    quiet = false;
    children(st).forEach(nested);
  }
  const trigger = (f) => {
    const name = f.type === 'Identifier' ? f.name : f.type === 'MemberExpression' && !f.computed ? f.property.name : null;
    if (f.type === 'MemberExpression' && f.object.type === 'Identifier' && f.object.name === 'app') return true;
    return !!name && ((DOC_METHODS.has(name) && name !== 'getField' && name !== 'getArray') || (/^AF/.test(name) && name !== 'AFMakeNumber'));
  };
  const triggers = nodesOf(ast).some((n) => (n.type === 'CallExpression' && trigger(n.callee)) || (n.type === 'AssignmentExpression' && n.left.type === 'MemberExpression') || (n.type === 'UpdateExpression' && n.argument.type === 'MemberExpression'));
  return { declared, bound, unsafeDecl, varDecl, triggers, globalReads, fieldUses, arrayUses, aliases, props, words: info.words, via, dynKey, dynVia, plain: set, opaque, assigns, needs, values, caught: info.caught, unsafe: unsafe || badCall };
}

// Calls a renamed script may make, deny by default: what call `c` needs to
// be allowed ([kind, variable] pairs checked against the whole document, see
// jsDocUnsafe), or why it isn't. `global`: a plain-name callee resolves to the
// global scope.
//  - a function the document declares (a plain name only ever set to
//    functions): ['fn', name]
//  - pure helpers by name (PURE_CALLS), util.printf/printd/printx/scand,
//    Math.*, app.alert / app.beep, new Array(...)
//  - field and document methods (DOC_METHODS) on this, event.target, a
//    getField(...) result or a variable only set to one (['field', name]),
//    or by plain name
//  - string, number and array methods (VALUE_METHODS) on a value: a literal,
//    arithmetic, a template, an allowed call's result, a field's .value or
//    event.value, or a plain variable (['value', name]); replace only with a
//    string or regex literal pattern
function callNeeds(c, global) {
  const f = c.callee;
  if (c.type === 'NewExpression') return f.type === 'Identifier' && global && f.name === 'Array' ? [] : 'new ' + (f.name || '(...)');
  if (f.type === 'Identifier') return global && (PURE_CALLS.test(f.name) || DOC_METHODS.has(f.name)) ? [] : [['fn', f.name]];
  if (f.type !== 'MemberExpression' || f.computed) return 'a call through x[...] or an expression';
  const o = f.object, m = f.property.name;
  const viewer = (name) => o.type === 'Identifier' && o.name === name;
  if (viewer('util') && ['printf', 'printd', 'printx', 'scand'].includes(m)) return [];
  if (viewer('Math') || (viewer('app') && APP_CALLS.has(m))) return [];
  if (DOC_METHODS.has(m)) {
    const r = docReceiver(o);
    return r ?? `${m}(...) on something other than this, event.target or a field`;
  }
  if (VALUE_METHODS.has(m)) {
    if (m === 'replace' && !(c.arguments[0]?.type === 'Literal' && (typeof c.arguments[0].value === 'string' || c.arguments[0].regex))) return 'replace(...) with a computed pattern';
    const r = valueReceiver(o);
    return r ?? `.${m}(...) on something that may not be a plain value`;
  }
  return `.${m}(...)`;
}
// this, event.target / event.source, a getField(...) result or an element of
// a getArray(...) result: [] (or ['field', name] for a variable, ['array',
// name] for an element of a variable), null for anything else
function docReceiver(o) {
  if (o.type === 'ThisExpression' || (o.type === 'MemberExpression' && !o.computed && o.object.type === 'Identifier' && o.object.name === 'event' && (o.property.name === 'target' || o.property.name === 'source'))) return [];
  if (fieldCall(o)) return [];
  if (o.type === 'Identifier') return [['field', o.name]];
  if (o.type === 'MemberExpression' && o.computed) return arrayCall(o.object) ? [] : o.object.type === 'Identifier' ? [['array', o.object.name]] : null;
  return null;
}
function valueReceiver(o) {
  if (plainValue(o)) return [];
  if (o.type === 'Identifier') return [['value', o.name]];
  if (o.type === 'CallExpression') {
    const f = o.callee;
    if (f.type === 'Identifier' && PURE_CALLS.test(f.name)) return [];
    if (f.type === 'MemberExpression' && !f.computed && (VALUE_METHODS.has(f.property.name) || (f.object.type === 'Identifier' && (f.object.name === 'util' || f.object.name === 'Math')))) return [];
    return null;
  }
  if (o.type === 'MemberExpression' && !o.computed && (o.property.name === 'value' || o.property.name === 'valueAsString')) {
    if (o.object.type === 'Identifier' && o.object.name === 'event') return [];
    return docReceiver(o.object);
  }
  return null;
}
// getField(...) (bare, or on this / event.target / a field): a field;
// getArray(...) on any of those: an array of fields, whose elements are fields
const fieldCall = (e) => docCall(e, 'getField');
const arrayCall = (e) => docCall(e, 'getArray');
function docCall(e, m) {
  if (e.type !== 'CallExpression') return false;
  const f = e.callee;
  if (f.type === 'Identifier') return f.name === m;
  return f.type === 'MemberExpression' && !f.computed && f.property.name === m && docReceiver(f.object) !== null;
}

// Field names a call takes must be literal strings, so they can follow a
// renamed field (see jsRewrite): getField("a"), resetForm(["a", "b"]),
// AFSimple_Calculate("SUM", new Array("a", "b")). Why call `n` breaks that, or ''.
const fieldName = (n) => (n?.type === 'Literal' && typeof n.value === 'string') || (n?.type === 'TemplateLiteral' && !n.expressions.length);
const nameList = (n) => (n?.type === 'ArrayExpression' || (n?.type === 'NewExpression' && n.callee.type === 'Identifier' && n.callee.name === 'Array') ? n.elements || n.arguments : null);
const fieldNames = (n) => fieldName(n) || !!nameList(n)?.every(fieldName);
function fieldNamesIssue(n) {
  const c = n.callee, a = n.arguments;
  const fn = c.type === 'Identifier' ? c.name : c.type === 'MemberExpression' && !c.computed ? c.property.name : null;
  if (fn === 'getField' && !(a.length === 1 && fieldName(a[0]))) return 'getField(...) with a computed name';
  if (fn === 'resetForm' && !(a.length === 0 || (a.length === 1 && fieldNames(a[0])))) return 'resetForm(...) with computed names';
  if (fn === 'AFSimple_Calculate' && !(a.length === 2 && fieldName(a[0]) && fieldNames(a[1]))) return 'AFSimple_Calculate(...) with computed names';
  return '';
}
// Why a later document's scripts (jsAnalyze results, all of them) can't be
// renamed for its clashing global names `clash`, or ''.
export function jsDocUnsafe(all, clash) {
  const plain = new Set(all.flatMap((x) => [...x.plain]));
  for (const x of all) for (const n of x.opaque) plain.delete(n);
  // what each name is ever set to, over all the scripts
  const kinds = new Map();
  for (const x of all) for (const [k, v] of x.assigns) kinds.set(k, new Set([...(kinds.get(k) || []), ...v]));
  const holdsFn = (k) => kinds.get(k)?.has('fn');
  // a name objects and the document look up themselves (toString when
  // coerced, ...): renaming one changes which function runs
  const reserved = clash.find((f) => RESERVED_NAMES.has(f));
  if (reserved) return `${reserved} is a name objects or the document use`;
  // a name that ever holds a field (set from getField(...), or from another
  // such name): only for its value or a field method
  const holding = (kind) => {
    const out = new Set([...kinds].filter(([, v]) => v.has(kind)).map(([k]) => k));
    for (let grew = true; grew;) {
      grew = false;
      for (const x of all) for (const [to, from] of x.aliases) if (out.has(from) && !out.has(to)) out.add(to), (grew = true);
    }
    return out;
  };
  const fields = holding('field'), arrays = holding('array');
  const field = all.flatMap((x) => [...x.fieldUses]).find((k) => fields.has(k));
  if (field) return `the field in ${field} used other than for its value or a field method`;
  // a name that ever holds an array of fields: only for an element (a field,
  // as above) or its length
  const array = all.flatMap((x) => [...x.arrayUses]).find((k) => arrays.has(k));
  if (array) return `the field array in ${array}, or an element of it, used other than for a field's value or method or its length`;
  // x.name can reach a global, or a function of the document (its source
  // shows the renamed names), unless x is a plain variable; a string can name one
  const reach = all.flatMap((x) => [...x.props, ...x.via.filter(([v]) => !plain.has(v)).map(([, p]) => p)]);
  const member = reach.find((f) => clash.includes(f) || holdsFn(f));
  if (member) return `a property named ${member}`;
  if (all.some((x) => clash.some((f) => x.words.has(f)))) return 'a string with a clashing name';
  // x[key] with a computed key on anything but a plain variable can reach any name
  if (all.some((x) => x.dynKey || x.dynVia.some((v) => !plain.has(v) && !arrays.has(v)))) return 'x[...] with a computed key';
  // the allow-list trusts these names to be the viewer's own, and other
  // documents' scripts read them as such: binding one at all (var Math;,
  // a parameter...) changes both
  const trusted = all.flatMap((x) => [...x.bound]).find(jsIsStandard);
  if (trusted) return `it binds ${trusted}, a standard or viewer name`;
  // a function's source shows the renamed names, and a renamed function its
  // new name, to anything that reads it as a value (f.name, String(f),
  // "" + f, var g = f, ...): a name that holds one of the document's
  // functions (functions are only ever bound straight to a name, see
  // outsideSubset) may only be declared and called; and a caught error's
  // message or stack can name a function
  const shown = [...kinds.keys()].find((f) => holdsFn(f) && all.some((x) => x.values.has(f)));
  if (shown) return `${shown} used as a value, not only called`;
  if (all.some((x) => x.caught)) return 'a caught error is read';
  const fns = new Set([...kinds].filter(([, v]) => [...v].every((t) => t === 'fn')).map(([k]) => k));
  for (const x of all) {
    const bad = [...x.needs.fn].find((n) => !fns.has(n));
    if (bad) return `a call to ${bad}(...), not a function of its own`;
    const notField = [...x.needs.field].find((n) => ![...(kinds.get(n) || ['other'])].every((t) => t === 'field'));
    if (notField) return `a method call on ${notField}, not only a field`;
    const notArray = [...x.needs.array].find((n) => ![...(kinds.get(n) || ['other'])].every((t) => t === 'array'));
    if (notArray) return `a method call on an element of ${notArray}, not only a field array`;
    const notPlain = [...x.needs.value].find((n) => !plain.has(n));
    if (notPlain) return `a method call on ${notPlain}, not only a plain value`;
  }
  return '';
}

// An expression that reads, calls and throws nothing: a primitive (see
// primitive), or an array or object literal of primitives and such literals
// as a whole (never an operand: coercing an object runs its toString).
function constant(e) {
  if (e.type === 'ArrayExpression') return e.elements.every((x) => x && constant(x));
  if (e.type === 'ObjectExpression') return e.properties.every((p) => p.type === 'Property' && !p.computed && p.kind === 'init' && !p.method && !p.shorthand && (p.key.name ?? p.key.value) !== '__proto__' && constant(p.value));
  return primitive(e);
}
// Number, string, boolean and null literals, and operators over them only.
function primitive(e) {
  switch (e.type) {
    case 'Literal': return e.value === null || ['number', 'string', 'boolean'].includes(typeof e.value);
    case 'TemplateLiteral': return !e.expressions.length;
    case 'UnaryExpression': return e.operator !== 'delete' && primitive(e.argument);
    case 'BinaryExpression': return e.operator !== 'in' && e.operator !== 'instanceof' && primitive(e.left) && primitive(e.right);
    case 'LogicalExpression': return primitive(e.left) && primitive(e.right);
    case 'ConditionalExpression': return primitive(e.test) && primitive(e.consequent) && primitive(e.alternate);
    default: return false;
  }
}

// An expression that can only be a literal, an object or array it builds, a
// function, or a primitive: never a document or the global object.
const PLAIN = new Set(['ObjectExpression', 'ArrayExpression', 'FunctionExpression', 'ArrowFunctionExpression', 'Literal', 'TemplateLiteral', 'BinaryExpression', 'UnaryExpression', 'UpdateExpression']);
function plainValue(e) {
  if (e.type === 'ObjectExpression') return e.properties.every((p) => p.type === 'Property' && !p.computed && p.kind === 'init' && !p.method);
  if (e.type === 'LogicalExpression') return plainValue(e.left) && plainValue(e.right);
  if (e.type === 'ConditionalExpression') return plainValue(e.consequent) && plainValue(e.alternate);
  if (e.type === 'SequenceExpression') return plainValue(e.expressions.at(-1));
  return PLAIN.has(e.type);
}

// The allow-list (callNeeds) and what is never allowed.
const PURE_CALLS = /^(AFSimple_Calculate|AFNumber_(Format|Keystroke)|AF(Percent|Date|Time|Special)_\w+|AFRange_Validate|AFMergeChange|AFMakeNumber|Number|String|parseInt|parseFloat|isNaN|isFinite)$/;
const DOC_METHODS = new Set(['getField', 'getArray', 'setFocus', 'setItems', 'buttonGetCaption', 'buttonSetCaption', 'clearItems', 'getItemAt', 'insertItemAt', 'deleteItemAt', 'isBoxChecked', 'checkThisBox', 'resetForm', 'calculateNow']);
const VALUE_METHODS = new Set(['toFixed', 'toString', 'toUpperCase', 'toLowerCase', 'indexOf', 'substring', 'substr', 'slice', 'split', 'join', 'replace', 'trim', 'charAt', 'push', 'pop']);
const APP_CALLS = new Set(['alert', 'beep']);
const FIELD_WRITES = new Set(['display', 'hidden', 'readonly', 'required', 'textColor', 'fillColor', 'borderColor', 'strokeColor', 'textSize', 'textFont', 'userName', 'defaultValue', 'charLimit', 'multiline', 'alignment', 'editable', 'doNotScroll', 'doNotSpellCheck', 'print', 'lineWidth', 'borderStyle', 'rotation', 'comb']);
const EVENT_PROPS = new Set(['value', 'change', 'changeEx', 'willCommit', 'rc', 'selStart', 'selEnd', 'keyDown', 'modifier', 'shift', 'commitKey', 'fieldFull', 'richChange', 'richChangeEx', 'richValue', 'name', 'type']);
const BANNED_PROPS = new Set(['constructor', '__proto__', 'prototype', 'setPrototypeOf', '__defineGetter__', '__defineSetter__', 'stack', 'callee', 'caller']);
// Object.prototype's names and the Acrobat document's (it is the global object)
const RESERVED_NAMES = new Set([
  'toString', 'valueOf', 'toLocaleString', 'hasOwnProperty', 'isPrototypeOf', 'propertyIsEnumerable', 'constructor', 'toSource', 'watch', 'unwatch',
  '__proto__', '__defineGetter__', '__defineSetter__', '__lookupGetter__', '__lookupSetter__', '__noSuchMethod__',
  'addAnnot', 'addField', 'addIcon', 'addLink', 'addScript', 'addThumbnails', 'addWatermarkFromFile', 'addWatermarkFromText', 'addWeblinks',
  'bringToFront', 'calculateNow', 'closeDoc', 'createDataObject', 'createTemplate', 'deletePages', 'exportAsFDF', 'exportAsText', 'exportAsXFDF',
  'exportDataObject', 'exportXFAData', 'extractPages', 'flattenPages', 'getAnnot', 'getAnnots', 'getDataObject', 'getField', 'getIcon', 'getLinks',
  'getNthFieldName', 'getNthTemplate', 'getOCGs', 'getPageBox', 'getPageLabel', 'getPageNthWord', 'getPageNumWords', 'getPageRotation',
  'getPageTransition', 'getPrintParams', 'getSound', 'getTemplate', 'getURL', 'gotoNamedDest', 'importAnFDF', 'importAnXFDF', 'importDataObject',
  'importIcon', 'importSound', 'importTextData', 'importXFAData', 'insertPages', 'mailDoc', 'mailForm', 'movePage', 'newPage', 'print',
  'removeDataObject', 'removeField', 'removeIcon', 'removeLinks', 'removeScript', 'removeTemplate', 'removeThumbnails', 'removeWeblinks',
  'replacePages', 'resetForm', 'saveAs', 'scroll', 'selectPageNthWord', 'setAction', 'setDataObjectContents', 'setOCGOrder', 'setPageAction',
  'setPageBoxes', 'setPageLabels', 'setPageRotations', 'setPageTabOrder', 'setPageTransitions', 'spawnPageFromTemplate', 'submitForm', 'syncAnnotScan',
  'author', 'baseURL', 'calculate', 'creator', 'dirty', 'disclosed', 'documentFileName', 'external', 'filesize', 'info', 'keywords', 'layout',
  'modDate', 'numFields', 'numPages', 'pageNum', 'path', 'producer', 'subject', 'title', 'URL', 'zoom', 'zoomType',
]);
const BANNED_GLOBALS = new Set(['Object', 'Reflect', 'Proxy', 'Function', 'eval']);
// Names the language or the viewer provides (or the allow-list trusts): the
// ECMAScript global object's properties (ES2024 and a little after), the
// capitalized ones the running engine has (over-including only costs a
// warning), Object.prototype's, and the viewer's.
const ECMA_GLOBALS = [
  'globalThis', 'Infinity', 'NaN', 'undefined', 'eval', 'isFinite', 'isNaN', 'parseFloat', 'parseInt', 'decodeURI', 'decodeURIComponent', 'encodeURI', 'encodeURIComponent', 'escape', 'unescape',
  'AggregateError', 'Array', 'ArrayBuffer', 'AsyncDisposableStack', 'Atomics', 'BigInt', 'BigInt64Array', 'BigUint64Array', 'Boolean', 'DataView', 'Date', 'DisposableStack', 'Error', 'EvalError',
  'FinalizationRegistry', 'Float16Array', 'Float32Array', 'Float64Array', 'Function', 'Int8Array', 'Int16Array', 'Int32Array', 'Intl', 'Iterator', 'JSON', 'Map', 'Math', 'Number', 'Object', 'Promise',
  'Proxy', 'RangeError', 'ReferenceError', 'Reflect', 'RegExp', 'Set', 'SharedArrayBuffer', 'String', 'SuppressedError', 'Symbol', 'SyntaxError', 'TypeError', 'Uint8Array', 'Uint8ClampedArray',
  'Uint16Array', 'Uint32Array', 'URIError', 'WeakMap', 'WeakRef', 'WeakSet', 'WebAssembly', 'arguments', 'console', 'structuredClone', 'queueMicrotask', 'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval',
];
const STANDARD_GLOBALS = new Set(ECMA_GLOBALS);
for (let o = globalThis; o; o = Object.getPrototypeOf(o)) for (const k of Object.getOwnPropertyNames(o)) if (/^[A-Z]/.test(k) || o === Object.prototype) STANDARD_GLOBALS.add(k);
// Acrobat's global and constant objects, and its object types
const ACROBAT_GLOBALS = new Set([
  'ADBC', 'app', 'border', 'catalog', 'collab', 'color', 'console', 'cursor', 'dbg', 'display', 'event', 'font', 'global', 'highlight', 'identity', 'Net', 'persistentData', 'position',
  'scaleHow', 'scaleWhen', 'search', 'security', 'SOAP', 'spell', 'style', 'trans', 'TTS', 'util', 'zoomtype', 'this',
  'Alerter', 'AlternatePresentation', 'Annotation', 'Annot3D', 'Bookmark', 'Certificate', 'CertificateDescriptor', 'Collection', 'Column', 'ColumnInfo', 'Connection', 'Data', 'DataSourceInfo',
  'Dialog', 'DirConnection', 'Directory', 'Doc', 'Embedded', 'EmbeddedPDF', 'Engine', 'Error', 'Event', 'Events', 'EventListener', 'Field', 'FDF', 'FullScreen', 'Icon', 'IconStream', 'Index',
  'Link', 'Marker', 'Markers', 'MediaOffset', 'MediaPlayer', 'MediaReject', 'MediaSelection', 'MediaSettings', 'MediaSource', 'Monitor', 'Monitors', 'OCG', 'Places', 'PlayerInfo', 'PlayerInfoList',
  'PrintParams', 'RDN', 'ReadStream', 'Rendition', 'Report', 'Row', 'Screen', 'SecurityHandler', 'SignatureInfo', 'Sound', 'Span', 'Statement', 'Template', 'Thermometer', 'TableInfo',
  'XFA', 'XMLData', 'ColorConvertAction', 'ADBC', 'Net', 'SOAP', 'Collab',
]);
export const jsIsStandard = (name) => STANDARD_GLOBALS.has(name) || ACROBAT_GLOBALS.has(name) || /^AF/.test(name) || PURE_CALLS.test(name) || DOC_METHODS.has(name) || VIEWER_OBJECTS.has(name) || GLOBAL_ALIASES.has(name) || BANNED_GLOBALS.has(name) || RESERVED_NAMES.has(name);
const GLOBAL_ALIASES = new Set(['globalThis', 'global', 'self', 'window', 'top', 'parent', 'frames']);
const VIEWER_OBJECTS = new Set(['app', 'event', 'console', 'util', 'color', 'display', 'font', 'identity', 'security', 'search', 'spell', 'style']);

// Every word a script contains (also inside strings and comments), and every
// identifier and string as the parser decodes them (f\u005f2 is f_2): names
// a new identifier must keep clear of.
const wordsOf = (t) => new Set(t.match(/[A-Za-z_$][\w$]*/g) || []);
export function jsIdentifiers(src) {
  const out = wordsOf(src);
  const visit = (n) => {
    if (n.type === 'Identifier' || n.type === 'PrivateIdentifier') out.add(n.name);
    else if (n.type === 'Literal' && typeof n.value === 'string') wordsOf(n.value).forEach((w) => out.add(w));
    else if (n.type === 'TemplateElement') wordsOf(n.value.cooked ?? n.value.raw).forEach((w) => out.add(w));
    children(n).forEach(visit);
  };
  const ast = jsParse(src);
  if (ast) visit(ast);
  return out;
}

// Rewrite a script for a renamed document: identifiers that resolve to the
// global scope and are in `names` (old -> new; a {shorthand} property becomes
// {name: newName} so its key stays), and field names in the string arguments
// of getField(...) and the field lists of resetForm(...) and AFSimple_Calculate(...) by `fields`
// (a function of the string and its kind, see `literal`, returning its new
// text or null to leave it; for resetForm() with no list, of null and 'all',
// returning the list to pass or null).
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
    // kind: 'one' (a field name), 'list' (AFSimple_Calculate's comma-separated
    // string); array elements are one name each
    const literal = (n, kind) => {
      if (n?.type === 'Literal' && typeof n.value === 'string') {
        const r = fields(n.value, kind);
        if (r != null) {
          const q = n.raw[0];
          edits.set(n.start, { end: n.end, text: q + r.replace(/\\/g, '\\\\').replaceAll(q, '\\' + q) + q });
        }
      } else if (n?.type === 'TemplateLiteral' && !n.expressions.length) {
        const r = fields(n.quasis[0].value.cooked, kind);
        if (r != null) edits.set(n.start, { end: n.end, text: '`' + r.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${') + '`' });
      } else if (n?.type === 'ArrayExpression' || (n?.type === 'NewExpression' && n.callee.type === 'Identifier' && n.callee.name === 'Array')) (n.elements || n.arguments).forEach((e) => literal(e, 'one'));
    };
    const calls = (n) => {
      if (n.type === 'CallExpression') {
        const c = n.callee, fn = c.type === 'Identifier' ? c.name : c.type === 'MemberExpression' && !c.computed ? c.property.name : null;
        if (fn === 'getField') literal(n.arguments[0], 'one');
        else if (fn === 'resetForm' && n.arguments.length) literal(n.arguments[0], 'one');
        else if (fn === 'resetForm') {
          // resetForm() resets the whole form: in a combined form, `fields(null,
          // 'all')` gives the list of this document's own fields instead
          const r = fields(null, 'all');
          if (r != null) edits.set(n.end - 1, { end: n.end - 1, text: r });
        } else if (fn === 'AFSimple_Calculate') n.arguments.slice(1).forEach((a) => literal(a, 'list')); // the first is the operation ("SUM")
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
