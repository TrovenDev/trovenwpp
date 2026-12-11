-- Additive: per-user permissions and profile photo. NULL permissions keep the previous access.
ALTER TABLE `TrovenUser` ADD COLUMN `permissions` TEXT NULL, ADD COLUMN `photo` TEXT NULL;
