CREATE TABLE `included_spending` (
	`month` text NOT NULL,
	`account_id` text NOT NULL,
	`owed` integer NOT NULL,
	`revision` integer NOT NULL,
	CONSTRAINT `included_spending_pk` PRIMARY KEY(`month`, `account_id`)
);
