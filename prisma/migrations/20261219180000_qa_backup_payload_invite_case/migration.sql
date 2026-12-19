-- Durable project snapshot payload + case-insensitive collaborator usernames.

ALTER TABLE "ProjectBackup" ADD COLUMN "payload" TEXT;

CREATE UNIQUE INDEX "ProjectMember_projectId_piUsername_lower_idx"
  ON "ProjectMember" ("projectId", lower("piUsername"));
