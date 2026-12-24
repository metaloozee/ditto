import { expect, it } from "vite-plus/test";

import { inShort, nameOfKind } from "../src/lib/apps.ts";

it.each([
	["developer tools", "Developer tools"],
	["ai agents", "AI agents"],
	["crm", "CRM"],
	["images & design", "Images and design"],
	["Other", "Other"],
])("names the kind %s as %s", (category, name) => {
	expect(nameOfKind(category)).toBe(name);
});

it.each([
	[
		"Daytona",
		"Daytona provides secure, elastic infrastructure for AI code. It has an API.",
		"Secure, elastic infrastructure for AI code",
	],
	[
		"Microsoft 365",
		"Microsoft 365 combines Outlook, Word and Excel",
		"Combines Outlook, Word and Excel",
	],
	[
		"Outlook",
		"Outlook is Microsoft's email platform, offering calendars",
		"Microsoft’s email platform",
	],
	["Cal", "Cal is a scheduling tool that lets people book time", "Scheduling tool"],
	["Blank", "", "Blank"],
])("sums up %s in a phrase that ends where the thought does", (name, description, short) => {
	expect(inShort(name, description)).toBe(short);
});
