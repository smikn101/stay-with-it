CREATE TABLE `sync_spaces` (
	`id` text PRIMARY KEY NOT NULL,
	`data` text NOT NULL,
	`timezone` text,
	`revision` integer DEFAULT 0 NOT NULL,
	`updated_at` integer NOT NULL
);
