-- Remove authentication and emoji reactions (see
-- docs/adr/0002-remove-authentication.md). Back up the database first.
--
-- Every wish is kept and gains its author's display name. Reactions are
-- intentionally dropped along with the user, session, account, verification
-- and legacy secret tables.
ALTER TABLE `wishes` ADD `author` text;--> statement-breakpoint
UPDATE `wishes`
SET `author` = coalesce(
  (SELECT `display_username` FROM `users` WHERE `users`.`id` = `wishes`.`user_id`),
  (SELECT `name` FROM `users` WHERE `users`.`id` = `wishes`.`user_id`),
  'Anonymous'
);--> statement-breakpoint
CREATE TABLE `__new_wishes` (
	`id` text PRIMARY KEY,
	`author` text NOT NULL,
	`name` text NOT NULL,
	`link` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text
);--> statement-breakpoint
INSERT INTO `__new_wishes` (`id`, `author`, `name`, `link`, `created_at`, `updated_at`)
SELECT `id`, `author`, `name`, `link`, `created_at`, `updated_at` FROM `wishes`;--> statement-breakpoint
-- Drop children before their parents so foreign keys cannot reject the drops.
DROP TABLE `wish_reactions`;--> statement-breakpoint
DROP TABLE `wishes`;--> statement-breakpoint
ALTER TABLE `__new_wishes` RENAME TO `wishes`;--> statement-breakpoint
DROP TABLE IF EXISTS `legacy_wishlist_secrets`;--> statement-breakpoint
DROP TABLE IF EXISTS `wishlist_secrets`;--> statement-breakpoint
DROP TABLE `account`;--> statement-breakpoint
DROP TABLE `sessions`;--> statement-breakpoint
DROP TABLE `verification`;--> statement-breakpoint
DROP TABLE `users`;--> statement-breakpoint
CREATE INDEX `wishes_created_at_idx` ON `wishes` (`created_at`);--> statement-breakpoint
CREATE INDEX `wishes_author_idx` ON `wishes` (`author`);
