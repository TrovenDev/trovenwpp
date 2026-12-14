-- Additive: remembers which conversations are archived.
ALTER TABLE "Chat" ADD COLUMN "archived" BOOLEAN NOT NULL DEFAULT false;
