-- Additive Troven team authentication tables. Existing instances/messages are untouched.
CREATE TABLE `TrovenBootstrap` (`id` VARCHAR(32) NOT NULL, PRIMARY KEY (`id`)) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `TrovenUser` (
 `id` VARCHAR(191) NOT NULL, `name` VARCHAR(100) NOT NULL, `email` VARCHAR(254) NOT NULL,
 `passwordHash` VARCHAR(512) NOT NULL, `role` VARCHAR(16) NOT NULL DEFAULT 'member',
 `active` BOOLEAN NOT NULL DEFAULT true, `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 `updatedAt` DATETIME(3) NOT NULL, UNIQUE INDEX `TrovenUser_email_key` (`email`), PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `TrovenSession` (
 `id` VARCHAR(64) NOT NULL, `userId` VARCHAR(191) NOT NULL, `expiresAt` DATETIME(3) NOT NULL, `credentialStamp` VARCHAR(64) NOT NULL,
 INDEX `TrovenSession_userId_idx` (`userId`), INDEX `TrovenSession_expiresAt_idx` (`expiresAt`), PRIMARY KEY (`id`),
 CONSTRAINT `TrovenSession_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `TrovenUser` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
