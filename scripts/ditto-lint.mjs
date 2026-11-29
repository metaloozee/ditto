import { readFileSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { parseSync } from "vite-plus";

// The RPC types and the lint rule read the same method declarations.
const root = fileURLToPath(new URL("../", import.meta.url));
const contract = resolve(root, "apps/web/src/lib/test-stage.ts");
const { program } = parseSync(contract, readFileSync(contract, "utf8"));
const testMethods = new Map();
for (const { declaration } of program.body) {
  if (declaration?.type !== "TSInterfaceDeclaration" || !declaration.id.name.endsWith("TestRpc"))
    continue;
  const rpc = declaration.id.name.replace(/TestRpc$/, "Rpc");
  testMethods.set(
    rpc,
    new Set(declaration.body.body.map((method) => method.key.name ?? method.key.value)),
  );
}

const guardTestRpc = {
  create(context) {
    function checkMethod(node) {
      const cls = node.parent.parent;
      const method = node.key.name ?? node.key.value;
      const declared = cls.implements.some(({ expression }) => {
        const imported = definition(context, expression)?.node.imported?.name;
        return testMethods.get(imported ?? expression.name)?.has(method);
      });
      if (!declared && !testMethods.get(cls.id?.name + "Rpc")?.has(method)) return;
      const first = node.value?.body?.body?.[0];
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
    return { MethodDefinition: checkMethod, PropertyDefinition: checkMethod };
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
    from === "#/lib/test-stage.ts" || resolve(dirname(context.physicalFilename), from) === contract
  );
}

function localType(context, type, seen = new Set()) {
  if (type?.type !== "TSTypeReference" || seen.has(type)) return type;
  const decl = definition(context, type.typeName)?.node;
  if (decl?.type !== "TSTypeAliasDeclaration") return type;
  seen.add(type);
  return localType(context, decl.typeAnnotation, seen);
}

function isHandlerTable(context, annotation) {
  const type = localType(context, annotation);
  if (!type) return false;
  if (type.type === "TSTypeLiteral") {
    return type.members.some(
      (member) =>
        member.type === "TSIndexSignature" &&
        member.parameters[0]?.typeAnnotation?.typeAnnotation.type === "TSStringKeyword" &&
        localType(context, member.typeAnnotation.typeAnnotation)?.type === "TSFunctionType",
    );
  }
  if (type.type !== "TSTypeReference") return false;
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
        if (!node.computed || node.object.type !== "Identifier" || node.property.type === "Literal")
          return;
        const declared = definition(context, node.object);
        if (
          node.parent.type === "AssignmentExpression" &&
          node.parent.left === node &&
          node.parent.operator === "="
        )
          return;
        const type =
          declared?.name.typeAnnotation?.typeAnnotation ?? declared?.node.init?.typeAnnotation;
        if (!isHandlerTable(context, type) || hasOwnGuard(context.sourceCode, node)) return;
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

function isIdentity(fn) {
  if (!fn?.params || fn.params[0]?.type !== "Identifier") return false;
  let result = fn.body;
  if (result?.type === "BlockStatement") {
    if (result.body.length !== 1 || result.body[0].type !== "ReturnStatement") return false;
    result = result.body[0].argument;
  }
  while (
    result?.type === "TSAsExpression" ||
    result?.type === "TSNonNullExpression" ||
    result?.type === "TSTypeAssertion" ||
    result?.type === "TSSatisfiesExpression"
  )
    result = result.expression;
  return result?.type === "Identifier" && result.name === fn.params[0].name;
}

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
          !isIdentity(resolveLocal(context, node.arguments[0])) ||
          !isServerBuilder(context, member.object)
        )
          return;
        context.report({
          node: node.arguments[0],
          message:
            "Validate the incoming value with a schema or runtime check. A parameter annotation disappears at runtime.",
        });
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
  },
};
