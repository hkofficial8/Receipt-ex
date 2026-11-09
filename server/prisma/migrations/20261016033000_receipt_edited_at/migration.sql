-- A person saved a correction. Null means the extracted values are untouched.
-- updatedAt already changes when extraction writes DONE, so it is not this flag.

ALTER TABLE "Receipt" ADD COLUMN "editedAt" TIMESTAMP(3);
