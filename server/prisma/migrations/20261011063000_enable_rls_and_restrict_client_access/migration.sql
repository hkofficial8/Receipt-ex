-- Lock the Data API out of app tables.
-- Prisma connects as the postgres role, which bypasses RLS.
-- anon and authenticated are the keys a browser would use.

ALTER TABLE "public"."Receipt" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."ReceiptItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."_prisma_migrations" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "public"."Receipt" FROM anon, authenticated;
REVOKE ALL ON TABLE "public"."ReceiptItem" FROM anon, authenticated;
REVOKE ALL ON TABLE "public"."_prisma_migrations" FROM anon, authenticated;

-- New tables created by postgres in public should not be granted to the browser roles.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON TABLES FROM anon, authenticated;
