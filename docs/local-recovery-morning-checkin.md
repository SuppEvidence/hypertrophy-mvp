# Morning check-in, dated steps and local tolerance

Patch baseline: main 195be7b (Update rep target logic).

## Install

1. Copy the included app/, components/, lib/, prisma/ and scripts/ folders into the project root, replacing matching files. Keep the new migration folder intact.
2. From the project root, with the normal .env.local database configuration, run:

       npx prisma migrate deploy
       npx prisma generate

3. Commit/push the replacement files to main for the usual Vercel deployment. Apply the migration before the new application serves requests. No dependency updates or library reanalysis are required. This patch does not deploy or modify your live database itself.

The migration adds nullable metric_logs.checkin_data, dated daily_activities, local_recovery_issues and local_recovery_checkins. It does not rewrite existing measurements, steps, soreness scores, exercise profiles or workouts. New tables have RLS enabled and all direct PUBLIC/anon/authenticated access revoked, matching the existing server-only coaching tables. App actions authenticate and scope every read/write to the signed-in user. Prisma must continue using the existing privileged server database connection; no service credentials go to the browser. No public storage or media changes.

## Morning use

Save weight/waist, previous night's sleep, current readiness/fatigue and local symptoms immediately. Steps are optional. Today's morning measurements use the save timestamp rather than a noon timestamp so a pre-workout review can read them immediately. Backdated measurements retain their chosen date.

Yesterday's steps defaults to the calendar day before the measurement date and displays the actual activity date. It can be changed explicitly. Blank means keep existing data; zero is a recorded zero. The separate Add or edit daily steps form can update any activity date without changing weight, sleep, symptoms or the latest recovery metric. Recent activity records show what has been saved, including today's entry. Current-day steps are excluded from completed-day coaching averages. The activity-summary calendar is Europe/Helsinki for this single-user app; the form's initial dates follow the browser calendar and remain explicitly editable when travelling.

A rolling seven-day mean includes recorded completed days only and shows its sample count. Missing days are never zero. New dated activity overrides legacy metric steps on the same date; existing legacy values are retained and read as fallback. Nutrition receives the completed-day activity history and mean instead of using today's partial total. Steps are not copied into the morning metric row under the wrong date.

Save draft retains pending step/report input but does not publish it to the activity or local-issue history. Complete the morning check-in to make it available for coaching.

## Local reports

The old combined soreness/joint-irritation scale is replaced in the daily form by optional location-based reporting. The existing visibility setting now reads Local soreness / discomfort. Original numeric ratings remain visible on old logs and available as legacy observations, but local soreness no longer contributes to the global fatigue score. That score still summarizes subjective general recovery; it is not a diagnosis.

Choose Nothing to report, add a location, or update an open issue. Main details: location, side, sensation, timing, familiarity/trend and movement impact. Warm-up response, delayed response and recent novelty/setup/dose changes are optional expandable details. Use the note for a more specific spot or provoking exercise. Updating an existing issue reuses its details; review the current values before saving. Choose Resolved explicitly when the issue has resolved. Skipping a report, removing it from an unsaved report, or choosing Nothing to report does not close an existing issue. Old open issues show the last report date and must be confirmed rather than treated as a permanent restriction.

Workout logger: expand Soreness / discomfort, then Detail or follow up this local issue. The same report fields and open issues are available. Press Save symptom details. This save attaches the exercise automatically and does not create legacy exercise/set pain flags. The existing pain/ache flag remains separately available for problems affecting that exposure, with its existing validation and downstream behaviour. Clearing that flag does not retrospectively resolve a local issue. Reports are training observations, not tissue diagnoses.

Reports preserve observation and recording dates. Backdated observations cannot reopen a more recently resolved issue. Historical workout analysis excludes current issue snapshots and reports entered after that workout's completion cutoff. Current coaches receive fresh open issues plus bounded recent observations.

## Coaching behaviour

T1, T2, workout analysis, general training advisor, weekly planner, volume coach, mesocycle review/design and nutrition coach receive compact dated local-recovery context within their existing calls. Recent completed exercise context includes prior recorded exposure counts to support novelty interpretation. Missing earlier logs only suggest possible novelty. Temporary travel alternatives stay explicitly uncertain; names/muscle labels respect the shared exercise-read model.

Shared guidance separates ordinary/novelty-related muscle soreness, uncertain local aches and worsening movement tolerance. Normal soreness alone does not establish excessive volume. Worsening execution, recurrent localized symptoms and delayed aggravation can warrant a targeted review even when performance is stable; warming up does not automatically clear a problem. Comparisons require relevant exercise/setup, ROM, effort, order, rest and set format. The system does not predict injuries, diagnose tissue pathology or estimate a recovery percentage.

Triage labels are product heuristics, not validated clinical thresholds or automatic instructions. Existing tier permissions, validators and approval requirements still apply. Coaches are told to consider existing intervention history and avoid stacking reductions for the same evidence; the new report does not itself trigger a general deload or alter the prescription.

## AI usage and limits

Saving metrics, steps or workout symptom details makes no AI call. No new schedules, auto-reviews, retries, alerts or background analyses were added. Existing coaching calls receive a compact shared policy and bounded local evidence. Payloads can grow with reported issues; this is not a guarantee of unchanged token count. Nutrition freshness checks include activity and symptom updates without automatically running a review. Weekly planning can reuse the existing dose assessment while considering the supplied new local symptoms.

Current context reads up to 40 open issues and 32 check-ins, sends the newest eight check-ins with up to eight entries each, and shortens notes to 180 characters. Recent exercise context uses up to 60 exposures from seven days and sends up to 12 distinct exercises. Full reports remain stored. Old symptoms are not automatically resolved. Detailed assessment of sparse reports remains uncertain and may require a targeted question. The change improves the information available to existing coaches rather than installing a new autonomous medical monitoring service.

## Verification

Passed: full Next.js production build, TypeScript, ESLint on changed source/tests, production boundary verification, new offline recovery/activity regression tests, 39 existing T2 policy checks, 18 existing offline T1 engine checks, nutrition delta/validation tests and T3 localized pain-opportunity tests.

New tests cover ordinary novel-exercise soreness, delayed worsening despite warm-up relief, separation from systemic fatigue, explicit unknown/resolved states, duplicate report validation, ownership, backdated ordering, morning-vs-draft publication, dated steps/zero/missing data, legacy/new step precedence, historical context isolation and absence of model dependencies in reporting.

No live database or provider calls were used. Database operations in regression tests are mocked; the PostgreSQL migration has not been executed against production. The separate disposable-database nutrition service suite requires an explicitly configured test database and was not run. Production build used verification-only CI=1 and NEXT_PRIVATE_UPGRADE_BUILD_CHILD=1 to avoid the Next CLI upgrade prompt subprocess in this environment; no deployment environment change is required.

Useful local checks:

    node scripts/test-local-recovery.mjs
    node --import tsx scripts/test-pre-workout-coach.ts
    npm run typecheck
    npm run build
