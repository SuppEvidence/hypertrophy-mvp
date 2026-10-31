BEGIN;
ALTER TABLE "metric_logs" ADD COLUMN "checkin_data" JSONB;
CREATE TABLE "daily_activities" (
 "id" UUID NOT NULL PRIMARY KEY, "user_id" UUID NOT NULL REFERENCES "profiles"("id") ON DELETE CASCADE,
 "date" DATE NOT NULL, "steps" INTEGER NOT NULL CHECK ("steps" BETWEEN 0 AND 200000), "updated_at" TIMESTAMP(3) NOT NULL,
 UNIQUE ("user_id", "date")
);
CREATE TABLE "local_recovery_issues" (
 "id" UUID NOT NULL PRIMARY KEY, "user_id" UUID NOT NULL REFERENCES "profiles"("id") ON DELETE CASCADE,
 "latest" JSONB NOT NULL, "observed_at" TIMESTAMP(3) NOT NULL, "resolved_at" TIMESTAMP(3)
);
CREATE INDEX "local_recovery_issues_user_id_resolved_at_observed_at_idx" ON "local_recovery_issues"("user_id", "resolved_at", "observed_at");
CREATE TABLE "local_recovery_checkins" (
 "id" UUID NOT NULL PRIMARY KEY, "user_id" UUID NOT NULL REFERENCES "profiles"("id") ON DELETE CASCADE,
 "source" TEXT NOT NULL, "source_id" TEXT NOT NULL, "observed_at" TIMESTAMP(3) NOT NULL,
 "recorded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "report" JSONB NOT NULL,
 UNIQUE ("user_id", "source", "source_id")
);
CREATE INDEX "local_recovery_checkins_user_id_observed_at_idx" ON "local_recovery_checkins"("user_id", "observed_at");
-- Server-only access, matching existing nutrition and coaching tables.
ALTER TABLE "daily_activities" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "local_recovery_issues" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "local_recovery_checkins" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "daily_activities", "local_recovery_issues", "local_recovery_checkins" FROM PUBLIC, anon, authenticated;
COMMIT;
