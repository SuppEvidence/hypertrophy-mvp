# Practical weekly dose reviews

Baseline: main 2392f0a (Recovery check in addition). Copy the included folders into the project, replacing matching files, then commit/push as usual. No database migration, dependency changes or exercise reanalysis.

Previously every configured muscle needed an AI doseReviews row, even if the row's reason could legitimately be empty. This rejected otherwise usable first-week and carry-forward plans for missing incidental muscle entries.

The new check runs after exercise continuity, slot normalization and deterministic completed-plus-proposed dose calculation. Routine target attainment needs no commentary row. INDIRECT_ONLY and zero-target muscles never require one. MAINTAIN muscles with no baseline or proposed primary work are treated as incidental coverage, rather than direct-work obligations; they also no longer generate misleading numeric shortfall text in the reconciliation summary. Explicit SPECIALIZE/GROW goals remain reviewable even if the plan proposes no primary work.

A real shortfall for a direct goal, removal of baseline maintenance work, or a direct-work increase above target still needs a nonempty coach explanation. Incidental-only/already-completed overshoots do not. All missing meaningful explanations are listed together with calculated totals and targets; no missing reasoning is fabricated. The error explicitly identifies an incomplete model response and says no date, exercise or priority change is required. The generic error footer no longer instructs users to inspect unrelated dates/exercises.

The existing dose calculations, secondary fractions, target settings, physical/time validation, approval workflow and first-week baseline remain in place. The review array capacity is raised from 30 to 200 to avoid an anatomy-expansion cap; routine reviews should be omitted. Saved older plans remain readable. This fixes the validation requirement for both full first-week W1 plans and carried-forward WD1 revisions.

No extra AI calls, automatic retries, repair calls or new triggers. Fewer unnecessary review entries should reduce output. Truly incomplete meaningful reasoning can still reject a response, with all problems shown together. The patch does not guarantee a model will never produce invalid output.

Validation: new dose-review regressions (routine/incidental omissions, zero targets, completed/secondary overshoot, meaningful deviations, maintenance baseline removal and collective errors); existing weekly-coach and slot-reference regressions; TypeScript; ESLint; production build. Checks are offline; no live database/provider changes were made.

Optional local checks:

    node --import tsx scripts/test-weekly-dose-reviews.ts
    node --import tsx scripts/test-weekly-coach.ts
    npm run typecheck
    npm run build
