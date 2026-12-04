import { readFileSync, statSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { parseSync } from "vite-plus";

const root = fileURLToPath(new URL("../", import.meta.url));
const src = resolve(root, "apps/web/src");
const guardFile = resolve(src, "lib/test-stage.ts");

// The methods the platform itself calls on a class that extends one of its bases. `onRequest`
// is what `agents/lifecycle` calls for a request no capability takes, once it owns `fetch`, and
// `onJob` what it calls for a due job the object pushed, once it owns `alarm`.
const durableObject = [
  "fetch",
  "alarm",
  "webSocketMessage",
  "webSocketClose",
  "webSocketError",
  "onRequest",
  "onJob",
];
const lifecycle = {
  "cloudflare:workers": { DurableObject: durableObject },
  "@cloudflare/containers": {
    Container: [...durableObject, "onStart", "onStop", "onError", "onActivityExpired"],
  },
};

/** A module's top-level interfaces, and where each imported name comes from. */
function tables(program, file) {
  const interfaces = new Map();
  const imports = new Map();
  for (const statement of program.body) {
    const declared = statement.declaration ?? statement;
    if (declared.type === "TSInterfaceDeclaration") interfaces.set(declared.id.name, declared);
    if (statement.type !== "ImportDeclaration") continue;
    const from = statement.source.value;
    const target = from.startsWith("#/")
      ? resolve(src, from.slice(2))
      : from.startsWith(".") && resolve(dirname(file), from);
    for (const specifier of statement.specifiers) {
      if (target && specifier.type === "ImportSpecifier")
        imports.set(specifier.local.name, { file: target, name: specifier.imported.name });
    }
  }
  return { file, interfaces, imports };
}

const loaded = new Map();
function load(file) {
  const modified = statSync(file, { throwIfNoEntry: false })?.mtimeMs;
  if (modified === undefined) return;
  if (loaded.get(file)?.modified !== modified) {
    const { program } = parseSync(file, readFileSync(file, "utf8"));
    loaded.set(file, { modified, module: tables(program, file) });
  }
  return loaded.get(file).module;
}

/**
 * The methods of the interface `name` and of those it extends, read from the same
 * declarations the RPC types use. A `*TestRpc` interface makes its methods `test`.
 */
function contract(module, name, methods = new Map(), seen = new Set()) {
  const visit = `${module.file}#${name}`;
  if (seen.has(visit)) return methods;
  seen.add(visit);
  const declared = module.interfaces.get(name);
  if (!declared) {
    const from = module.imports.get(name);
    const target = from && load(from.file);
    return target ? contract(target, from.name, methods, seen) : methods;
  }
  const kind = name.endsWith("TestRpc") ? "test" : "product";
  for (const { key } of declared.body.body) {
    const method = key?.name ?? key?.value;
    if (method !== undefined && methods.get(method) !== "test") methods.set(method, kind);
  }
  for (const { expression } of declared.extends) {
    if (expression.type === "Identifier") contract(module, expression.name, methods, seen);
  }
  return methods;
}

const guardTestRpc = {
  create(context) {
    const module = tables(context.sourceCode.ast, context.physicalFilename);
    const classes = [];

    function enter(node) {
      const methods = new Map();
      for (const { expression } of node.implements ?? []) {
        if (expression.type === "Identifier") contract(module, expression.name, methods);
      }
      const base =
        node.superClass?.type === "Identifier" && definition(context, node.superClass)?.node;
      classes.push({
        methods,
        callbacks:
          base?.type === "ImportSpecifier" &&
          lifecycle[base.parent.source.value]?.[base.imported.name],
        scheduled: new Set(),
        unclassified: [],
      });
    }

    function exit() {
      const { scheduled, unclassified } = classes.pop();
      for (const key of unclassified) {
        if (scheduled.has(key.name ?? key.value)) continue;
        context.report({
          node: key,
          message:
            "Declare this method in the class's Rpc interface, or in its TestRpc interface with the testStageOnly(this.env) guard, or make it #private. It belongs to no RPC contract, and every RPC caller can reach a public method.",
        });
      }
    }

    function checkMember(node) {
      const cls = classes.at(-1);
      if (node.static || node.computed || node.key.type === "PrivateIdentifier") return;
      if (node.kind === "constructor" || !node.value?.body) return;
      const kind = cls.methods.get(node.key.name ?? node.key.value);
      if (kind === "test") return checkGuard(node);
      // Only prototype members travel over RPC, so a field needs no contract.
      if (kind || !cls.callbacks || node.type === "PropertyDefinition") return;
      if (!cls.callbacks.includes(node.key.name)) cls.unclassified.push(node.key);
    }

    function checkGuard(node) {
      const first = node.value.body.body?.[0];
      const call = first?.type === "ExpressionStatement" && first.expression;
      const env = call?.arguments?.[0];
      if (
        call?.type === "CallExpression" &&
        isTestGuard(context, call.callee) &&
        env?.type === "MemberExpression" &&
        env.object.type === "ThisExpression" &&
        !env.computed &&
        env.property.name === "env"
      )
        return;
      context.report({
        node: node.key,
        message:
          "Call testStageOnly(this.env) first. An RPC caller can reach this method independently of the HTTP route.",
      });
    }

    return {
      ClassDeclaration: enter,
      ClassExpression: enter,
      "ClassDeclaration:exit": exit,
      "ClassExpression:exit": exit,
      MethodDefinition: checkMember,
      PropertyDefinition: checkMember,
      // The platform calls a method the class schedules by name, as it calls a lifecycle method.
      CallExpression(node) {
        const { callee } = node;
        const name = node.arguments[1];
        if (
          callee.type === "MemberExpression" &&
          callee.object.type === "ThisExpression" &&
          callee.property.name === "schedule" &&
          name?.type === "Literal"
        )
          classes.at(-1)?.scheduled.add(name.value);
      },
    };
  },
};

function definition(context, identifier) {
  for (let scope = context.sourceCode.getScope(identifier); scope; scope = scope.upper) {
    const variable = scope.set.get(identifier.name);
    if (variable) return variable.defs[0];
  }
}

function isTestGuard(context, callee) {
  if (callee.type !== "Identifier") return false;
  const spec = definition(context, callee)?.node;
  if (spec?.type !== "ImportSpecifier" || spec.imported.name !== "testStageOnly") return false;
  const from = spec.parent.source.value;
  return (
    from === "#/lib/test-stage.ts" || resolve(dirname(context.physicalFilename), from) === guardFile
  );
}

/** A type with its local aliases followed, down to an interface's body. */
function localType(context, type, seen = new Set()) {
  if (type?.type !== "TSTypeReference" || seen.has(type)) return type;
  const decl = definition(context, type.typeName)?.node;
  if (decl?.type === "TSInterfaceDeclaration") return decl.body;
  if (decl?.type !== "TSTypeAliasDeclaration") return type;
  seen.add(type);
  return localType(context, decl.typeAnnotation, seen);
}

/**
 * What this file says an expression is: its type annotation, or the object literal or
 * class body it names.
 */
function shape(context, node, seen = new Set()) {
  if (!node || seen.has(node)) return;
  seen.add(node);
  switch (node.type) {
    case "ObjectExpression":
      return node;
    case "TSNonNullExpression":
    case "ParenthesizedExpression":
      return shape(context, node.expression, seen);
    case "TSAsExpression":
    case "TSSatisfiesExpression":
      return node.typeAnnotation.typeName?.name === "const"
        ? shape(context, node.expression, seen)
        : node.typeAnnotation;
    case "ThisExpression": {
      let parent = node.parent;
      while (parent && parent.type !== "ClassBody") parent = parent.parent;
      return parent;
    }
    case "Identifier": {
      const declared = definition(context, node);
      const annotation = declared?.name.typeAnnotation?.typeAnnotation;
      if (annotation || !declared || declared.node.id !== declared.name) return annotation;
      return shape(context, declared.node.init, seen);
    }
    case "MemberExpression": {
      if (node.computed && node.property.type !== "Literal") return;
      const owner = localType(context, shape(context, node.object, seen));
      const member = (owner?.properties ?? owner?.members ?? owner?.body)?.find?.(
        ({ key, computed }) =>
          key &&
          !computed &&
          (key.type === "PrivateIdentifier") === (node.property.type === "PrivateIdentifier") &&
          (key.name ?? key.value) === (node.property.name ?? node.property.value),
      );
      return member?.typeAnnotation?.typeAnnotation ?? shape(context, member?.value, seen);
    }
  }
}

function isHandlerTable(context, annotation) {
  const type = localType(context, annotation);
  if (type?.type === "TSTypeLiteral" || type?.type === "TSInterfaceBody") {
    return (type.members ?? type.body).some(
      (member) =>
        member.type === "TSIndexSignature" &&
        member.parameters[0]?.typeAnnotation?.typeAnnotation.type === "TSStringKeyword" &&
        localType(context, member.typeAnnotation.typeAnnotation)?.type === "TSFunctionType",
    );
  }
  if (type?.type !== "TSTypeReference") return false;
  const [key, value] = type.typeArguments?.params ?? [];
  return (
    type.typeName.name === "Record" &&
    localType(context, key)?.type === "TSStringKeyword" &&
    localType(context, value)?.type === "TSFunctionType"
  );
}

function hasOwnGuard(source, access) {
  function checksKey(call) {
    return (
      call?.type === "CallExpression" &&
      call.callee.object?.name === "Object" &&
      call.callee.property?.name === "hasOwn" &&
      call.arguments.length === 2 &&
      source.getText(call.arguments[0]) === source.getText(access.object) &&
      source.getText(call.arguments[1]) === source.getText(access.property)
    );
  }
  for (let child = access; child.parent; child = child.parent) {
    const parent = child.parent;
    if (parent.consequent === child && checksKey(parent.test)) return true;
    if (parent.operator === "&&" && parent.right === child && checksKey(parent.left)) return true;
    if (parent.type === "BlockStatement") {
      const previous = parent.body[parent.body.indexOf(child) - 1];
      if (
        previous?.type !== "IfStatement" ||
        previous.test.operator !== "!" ||
        !checksKey(previous.test.argument)
      )
        continue;
      const branch = previous.consequent;
      const exit = branch.type === "BlockStatement" ? branch.body.at(-1) : branch;
      if (exit?.type === "ReturnStatement" || exit?.type === "ThrowStatement") return true;
    }
    if (
      ["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"].includes(parent.type)
    )
      break;
  }
  return false;
}

const ownToolLookup = {
  create(context) {
    return {
      MemberExpression(node) {
        if (!node.computed || node.property.type === "Literal") return;
        if (
          node.parent.type === "AssignmentExpression" &&
          node.parent.left === node &&
          node.parent.operator === "="
        )
          return;
        if (!isHandlerTable(context, shape(context, node.object))) return;
        if (hasOwnGuard(context.sourceCode, node)) return;
        context.report({
          node,
          message:
            "Use Map.get(name) or guard the lookup with Object.hasOwn(table, name). Only registered handlers may run.",
        });
      },
    };
  },
};

function resolveLocal(context, node, seen = new Set()) {
  if (node?.type !== "Identifier" || seen.has(node)) return node;
  seen.add(node);
  const decl = definition(context, node)?.node;
  if (decl?.type === "VariableDeclarator") return resolveLocal(context, decl.init, seen);
  return decl ?? node;
}

function isServerBuilder(context, node, seen = new Set()) {
  const call = resolveLocal(context, node);
  if (call?.type !== "CallExpression" || seen.has(call)) return false;
  seen.add(call);
  const callee = call.callee;
  if (callee.type === "MemberExpression") {
    const ns = resolveLocal(context, callee.object);
    if (ns?.type === "ImportNamespaceSpecifier") {
      return (
        ns.parent.source.value === "@tanstack/react-start" &&
        callee.property.name === "createServerFn"
      );
    }
    return isServerBuilder(context, callee.object, seen);
  }
  const specifier = resolveLocal(context, callee);
  return (
    specifier?.type === "ImportSpecifier" &&
    specifier.imported.name === "createServerFn" &&
    specifier.parent.source.value === "@tanstack/react-start"
  );
}

const FUNCTIONS = new Set(["ArrowFunctionExpression", "FunctionExpression", "FunctionDeclaration"]);

const validateServerInput = {
  create(context) {
    return {
      CallExpression(node) {
        const member = node.callee;
        if (
          member.type !== "MemberExpression" ||
          !["validator", "inputValidator"].includes(member.property.name ?? member.property.value)
        )
          return;
        if (
          !FUNCTIONS.has(resolveLocal(context, node.arguments[0])?.type) ||
          !isServerBuilder(context, member.object)
        )
          return;
        context.report({
          node: node.arguments[0],
          message:
            "Pass a schema, such as z.object({ botId: z.string().min(1) }). A function validator returns the type its annotation claims, whether or not it checked every field.",
        });
      },
    };
  },
};

const noDoubleCast = {
  create(context) {
    function check(node) {
      let inner = node.expression;
      while (inner.type === "ParenthesizedExpression") inner = inner.expression;
      if (inner.type !== "TSAsExpression" && inner.type !== "TSTypeAssertion") return;
      if (!["TSUnknownKeyword", "TSAnyKeyword"].includes(inner.typeAnnotation.type)) return;
      context.report({
        node,
        message:
          "Give the value its real type, or check it at runtime and narrow it. A cast through unknown silences the compiler exactly where the two types disagree.",
      });
    }
    return { TSAsExpression: check, TSTypeAssertion: check };
  },
};

function isJsonRead(node) {
  const { callee } = node;
  if (callee.type !== "MemberExpression" || callee.computed) return false;
  if (callee.property.name === "json") return node.arguments.length === 0;
  return callee.object.name === "JSON" && callee.property.name === "parse";
}

/** What a read's value leaves as: past its `await`, its `.catch()` and its `??` fallback. */
function carried(node) {
  for (;;) {
    const { parent } = node;
    if (
      ["AwaitExpression", "ParenthesizedExpression", "ChainExpression"].includes(parent.type) ||
      (parent.type === "LogicalExpression" && parent.left === node)
    )
      node = parent;
    else if (
      parent.type === "MemberExpression" &&
      parent.object === node &&
      parent.property.name === "catch" &&
      parent.parent.callee === parent
    )
      node = parent.parent;
    else return node;
  }
}

const isUnknown = (annotation) => annotation?.typeAnnotation.type === "TSUnknownKeyword";

const decodeJson = {
  create(context) {
    return {
      CallExpression(node) {
        if (!isJsonRead(node)) return;
        const value = carried(node);
        const { parent } = value;
        const decoded =
          parent.type === "ExpressionStatement" ||
          (parent.type === "VariableDeclarator" && isUnknown(parent.id.typeAnnotation)) ||
          (parent.type === "AssignmentExpression" &&
            parent.right === value &&
            parent.left.type === "Identifier" &&
            isUnknown(definition(context, parent.left)?.name.typeAnnotation)) ||
          (["CallExpression", "NewExpression"].includes(parent.type) &&
            parent.arguments.includes(value)) ||
          (parent.type === "TSAsExpression" && parent.typeAnnotation.type === "TSUnknownKeyword");
        if (decoded && !node.typeArguments) return;
        context.report({
          node,
          message:
            "Keep the parsed value unknown (const body: unknown = await response.json()), then decode it with a schema or narrow it with runtime checks. A cast or an annotation accepts whatever was sent.",
        });
      },
    };
  },
};

const nameTransitions = {
  create(context) {
    function check(node, text) {
      if (!/(?<![\w-])transition-all(?![\w-])/.test(text)) return;
      context.report({
        node,
        message:
          "Name the properties that change, such as transition-[color,background-color,box-shadow]. `all` also animates layout changes. See Motion in DESIGN.md.",
      });
    }
    return {
      Literal(node) {
        if (typeof node.value === "string") check(node, node.value);
      },
      TemplateElement(node) {
        check(node, node.value.raw);
      },
    };
  },
};

const requireProject = {
  meta: { schema: [{ type: "array", items: { type: "string" } }] },
  create(context) {
    const file = relative(root, context.physicalFilename).split(sep).join("/");
    if (context.options[0].includes(file)) return {};
    return {
      Program(node) {
        context.report({
          node,
          message:
            "This TypeScript file belongs to no compiler project. Include it in the tsconfig for its runtime.",
        });
      },
    };
  },
};

export default {
  meta: { name: "ditto" },
  rules: {
    "guard-test-rpc": guardTestRpc,
    "own-tool-lookup": ownToolLookup,
    "validate-server-input": validateServerInput,
    "require-project": requireProject,
    "no-double-cast": noDoubleCast,
    "decode-json": decodeJson,
    "name-transitions": nameTransitions,
  },
};
