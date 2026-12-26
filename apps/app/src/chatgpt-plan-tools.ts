const NAMESPACE = "ditto";

type Item = { type?: string; namespace?: string };

export function inTheNamespaceThePlanNeeds(payload: unknown): unknown {
	const { input, tools } = payload as { input: Item[]; tools?: Item[] };
	if (!tools?.length) return payload;
	return {
		...(payload as object),
		input: input.map((item) =>
			item.type === "function_call" ? { ...item, namespace: NAMESPACE } : item,
		),
		tools: [
			{
				type: "namespace",
				name: NAMESPACE,
				description:
					"What you can do in Ditto: the owner's apps, the shared computer and your team.",
				tools,
			},
		],
	};
}
