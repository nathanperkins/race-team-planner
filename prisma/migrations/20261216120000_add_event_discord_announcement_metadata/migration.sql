-- AlterTable
ALTER TABLE "Event" ADD COLUMN "lastDiscordAnnouncedAt" TIMESTAMP(3),
ADD COLUMN "lastDiscordAnnouncedBy" TEXT;
