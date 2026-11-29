import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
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

export default {
  meta: { name: "ditto" },
  rules: {
    "guard-test-rpc": guardTestRpc,
  },
};
