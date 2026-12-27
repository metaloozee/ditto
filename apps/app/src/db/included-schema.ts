import { integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const includedSpending = sqliteTable(
	"included_spending",
	{
		month: text("month").notNull(),
		accountId: text("account_id").notNull(),
		owed: integer("owed").notNull(),
		revision: integer("revision").notNull(),
	},
	(table) => [primaryKey({ columns: [table.month, table.accountId] })],
);
