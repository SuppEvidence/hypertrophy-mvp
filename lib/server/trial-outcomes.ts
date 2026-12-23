import "server-only";
import { prisma } from "@/lib/db/prisma";
import { getUserExercisePrisma } from "./effective-exercise-data";
import { followUpSchema } from "@/lib/coaching/decision-follow-up";
import { compareTrialAnchors, trialReviewSnapshotSchema, volumeTrialEvidenceSchema, type TrialAnchor } from "@/lib/coaching/trial-outcomes";
import { trialAdherence, trialReview } from "@/lib/nutrition/trial-review";
import { getEnergyPhaseTimeline } from "./energy-phases";
import { secondaryContributionFor } from "@/lib/coaching/secondary-contribution";
import { helsinkiDate } from "@/lib/coaching/weekly-coach-calendar";
import { parseWeeklyCoachPlan, weeklyOccurrenceFromSummary } from "@/lib/coaching/weekly-coach-runtime";
import { readAdaptiveFinish } from "@/lib/coaching/adaptive-finish";
import { isEdtSetType } from "@/lib/coaching/set-type-classification";

const DAY = 86_400_000;
const object = (value: unknown) => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const numeric = (value: unknown) => value == null || !Number.isFinite(Number(value)) ? null : Number(value);

export async function buildVolumeTrialEvidence(userId: string, input: {
  programId: string; mesocycleId: string | null; muscleId: string; exerciseIds: string[]; from: Date; proposal: unknown;
}, now = new Date()) {
  const { programId, mesocycleId, muscleId, exerciseIds, from } = input;
  const span = Math.min(42 * DAY, Math.max(0, +now - +from));
  const end = new Date(+from + span);
  const baseline = new Date(+from - span);
  const [sessions, timeline, overlapping] = await Promise.all([
    getUserExercisePrisma(userId).workoutSession.findMany({
      where: { userId, programId, status: "COMPLETED", performedAt: { gte: baseline, lte: end } },
      orderBy: { performedAt: "asc" },
      select: { performedAt: true, completedAt: true, mesocycleId: true, templateId: true,
        exercises: { orderBy: { sortOrder: "asc" }, select: { exerciseId: true, exerciseChoiceIntent: true, painFlag: true, muscleSnapshot: true,
          exercise: { select: { name: true, primaryMuscles: { select: { muscleId: true } }, secondaryMuscles: { select: { muscleId: true, contributionEstimate: true } } } },
          sets: { where: { isCompleted: true }, orderBy: { setNumber: "asc" }, select: {
            weight: true, reps: true, rir: true, painFlag: true, setTypeId: true, intensifierDetails: true, startedAt: true, endedAt: true,
            setType: { select: { name: true, slug: true, isIntensifier: true, multiplier: true } },
          } },
        } },
      },
    }),
    getEnergyPhaseTimeline(userId, end),
    prisma.coachingIntervention.count({ where: { userId, programId, status: "ACCEPTED", stage: "T3_VOLUME",
      decidedAt: { gt: from, lte: end }, sourceDecision: { targetMuscleId: muscleId } } }),
  ]);
  const intended = Array.isArray(object(object(input.proposal).appliedPreview).muscles)
    ? (object(object(input.proposal).appliedPreview).muscles as unknown[]).map(object).find(row => row.muscleId === muscleId) : null;
  const planned = intended && typeof intended.before === "number" && typeof intended.after === "number" ? { before: intended.before, after: intended.after } : null;
  const nextBlock = sessions.find(session => +session.performedAt >= +from && session.mesocycleId !== null && session.mesocycleId !== mesocycleId);
  const summarize = (post: boolean) => {
    let effective = 0, exposures = 0, symptomExposures = 0, completed = 0;
    const anchors: TrialAnchor[] = [];
    for (const session of sessions) {
      if (post && nextBlock && +session.performedAt >= +nextBlock.performedAt) continue;
      if (session.completedAt && +session.completedAt > +end) continue;
      if ((+session.performedAt >= +from) !== post || (post && session.mesocycleId !== mesocycleId)) continue;
      if (session.exercises.some(row => row.sets.length > 0)) completed++;
      const date = helsinkiDate(session.performedAt);
      const phase = timeline.find(p => p.startDate <= date && (!p.endDateExclusive || p.endDateExclusive > date));
      const ordered = session.exercises;
      for (const [position, row] of ordered.entries()) {
        const primary = row.exercise.primaryMuscles.some(link => link.muscleId === muscleId);
        const factor = primary ? 1 : secondaryContributionFor(row.exercise.secondaryMuscles.find(link => link.muscleId === muscleId));
        const symptomatic = row.painFlag || row.sets.some(set => set.painFlag);
        if (factor > 0 && row.sets.length) {
          exposures++;
          symptomExposures += Number(symptomatic);
          effective += factor * row.sets.reduce((sum, set) => sum + Number(set.setType.multiplier), 0);
        }
        if (!exerciseIds.includes(row.exerciseId) || symptomatic || ["TEMPORARY", "ONE_OFF_EQUIVALENT"].includes(row.exerciseChoiceIntent ?? "")) continue;
        const set = row.sets[0];
        if (!set || set.setType.isIntensifier || isEdtSetType(set.setType) ||
            object(set.intensifierDetails).executionCompromised || set.reps == null || set.reps < 1) continue;
        const weight = numeric(set.weight), rir = numeric(set.rir);
        if (weight === null || rir === null) continue;
        const preceding = ordered.slice(0, position).flatMap(item => item.sets);
        const byTime = ordered.flatMap(item => item.sets);
        const firstTimestamp = set.startedAt ? +set.startedAt : null;
        const timingComplete = firstTimestamp !== null && byTime.every(item => item === set || (item.endedAt !== null && item.startedAt !== null));
        const earlier = timingComplete ? byTime.filter(item => item.endedAt && +item.endedAt <= firstTimestamp!) : preceding;
        const lastEnded = Math.max(...earlier.flatMap(item => item.endedAt ? [+item.endedAt] : []));
        const gap = firstTimestamp !== null ? (firstTimestamp - lastEnded) / 1000 : NaN;
        anchors.push({ exerciseId: row.exerciseId, exercise: row.exercise.name, position, templateId: session.templateId,
          context: typeof object(row.muscleSnapshot).basis === "string" ? String(object(row.muscleSnapshot).basis) : "unknown setup",
          weight, reps: set.reps, rir, setTypeId: set.setTypeId,
          precedingSets: earlier.length, restSeconds: Number.isFinite(gap) && gap >= 0 && gap <= 1800 ? gap : null,
          phase: phase ? `${phase.phase}:${phase.startDate}` : null });
      }
    }
    const days = (post && nextBlock ? Math.max(0, +nextBlock.performedAt - +from) : span) / DAY;
    return { anchors, stats: { days: Math.round(days), weeklyDose: days >= 7 && completed ? Math.round(effective * 70 / days) / 10 : null,
      exposures, symptomExposures } };
  };
  const before = summarize(false), after = summarize(true);
  return volumeTrialEvidenceSchema.parse({ planned, before: before.stats, after: after.stats,
    comparisons: compareTrialAnchors(before.anchors.toReversed(), after.anchors).slice(0, 6),
    cautions: [
      ...(planned && before.stats.weeklyDose !== null && after.stats.weeklyDose !== null &&
        Math.abs(planned.after - planned.before) >= .5 &&
        (after.stats.weeklyDose - before.stats.weeklyDose) * Math.sign(planned.after - planned.before) < .5
        ? ["Logged weekly dose didn’t clearly move in the prescribed direction. Check delivery before interpreting the response."] : []),
      ...(after.stats.exposures < 3 ? ["Few exposures since the change. There may not be enough evidence to judge the response."] : []),
      ...(overlapping ? ["Another volume decision for this muscle overlapped. Don’t attribute the response to this trial alone."] : []),
      ...(nextBlock ? ["A different block appears in the follow-up window. Its sessions aren’t counted as delivery of this trial."] : []),
      "Performance comparisons are approximate; unrecorded setup, execution and rest may differ. These observations cannot establish causation.",
    ],
  });
}

/** Read-only, compact evidence for model requests. No background AI and no prescriptions. */
export async function getReviewedTrialMemory(userId: string, scope: {
  at?: Date; programId?: string; exerciseIds?: string[]; nutrition?: boolean; weekly?: boolean; maximum?: number;
} = {}) {
  const at = scope.at ?? new Date();
  const maximum = scope.maximum ?? 5;
  const recorded = { path: ["followUp", "outcome"], in: ["KEEP", "ADJUST", "REVERT"] } as const;
  const [training, nutrition, approvedWeeks] = await Promise.all([
    prisma.coachingIntervention.findMany({ where: { userId, stage: "T3_VOLUME", status: "ACCEPTED", decidedAt: { lte: at },
      ...(scope.programId ? { programId: scope.programId } : {}), OR: recorded.in.map(outcome => ({ proposal: { path: [...recorded.path], equals: outcome } })) },
      orderBy: { updatedAt: "desc" }, take: 20, select: { decidedAt: true, updatedAt: true, proposal: true, sourceDecision: { select: { targetMuscleId: true, targetMuscleName: true } } } }),
    scope.nutrition ? prisma.nutritionEvent.findMany({ where: { userId, kind: "ACCEPTED", createdAt: { lte: at },
      OR: recorded.in.map(outcome => ({ details: { path: [...recorded.path], equals: outcome } })) },
      orderBy: { createdAt: "desc" }, take: maximum * 3, select: { createdAt: true, details: true } }) : [],
    scope.weekly ? prisma.weeklyCoachPlan.findMany({ where: { userId, status: "APPROVED", approvedAt: { lte: at },
      ...(scope.programId ? { programId: scope.programId } : {}) },
      orderBy: { weekStart: "desc" }, take: 5, select: { proposal: true, weekStart: true, approvedAt: true } }) : [],
  ]);
  const compact = (payload: unknown, date: Date, changed: Date) => {
    const data = object(payload), followUp = followUpSchema.safeParse(data.followUp), review = trialReviewSnapshotSchema.safeParse(data.reviewedOutcome);
    const reviewedAt = review.success ? review.data.reviewedAt : changed.toISOString();
    if (!followUp.success || !followUp.data.outcome || (scope.at && !review.success) || +new Date(reviewedAt) > +at) return [];
    return [{ date: helsinkiDate(date), reviewedAt, expected: followUp.data.expected.slice(0, 220), disposition: followUp.data.outcome,
      observed: review.success ? review.data.observation : null, note: followUp.data.outcomeNote?.slice(0, 200) ?? null,
      implementation: review.success ? review.data.implementation : "UNVERIFIED" }];
  };
  const ids = scope.exerciseIds ? new Set(scope.exerciseIds) : null;
  const weeklyChanges = approvedWeeks.flatMap(record => {
    const plan = parseWeeklyCoachPlan(record.proposal);
    return (plan?.exerciseChanges ?? []).flatMap(change => {
      const session = plan?.workouts.find(workout => workout.date === change.date &&
        workout.items.some(item => item.sourceSlotId === change.sourceSlotId && item.exerciseId === change.toExerciseId));
      return session ? [{ change, occurrenceId: session.id, week: record.weekStart, approvedAt: record.approvedAt! }] : [];
    });
  });
  const weeklySessions = scope.weekly ? await prisma.workoutSession.findMany({
    where: { userId, status: "COMPLETED", ...(scope.programId ? { programId: scope.programId } : {}),
      performedAt: { gte: new Date(Math.min(+at - 42 * DAY, ...weeklyChanges.map(row => +row.week - DAY))), lt: at } },
    orderBy: { performedAt: "desc" }, take: 60,
    select: { performedAt: true, completedAt: true, prescriptionSummary: true, exercises: {
      select: { exerciseId: true, exerciseChoiceIntent: true, painFlag: true, exercise: { select: { name: true } },
        sets: { where: { isCompleted: true }, select: { painFlag: true } } },
    } },
  }) : [];
  return {
    use: "Reviewed trials are personal observations, not causal proof or standing instructions. Unverified implementation, weak comparisons and overlapping changes limit inference.",
    training: training.flatMap(row => {
      const preview = object(object(row.proposal).appliedPreview);
      const slots = Array.isArray(preview.slots) ? preview.slots.map(object) : [];
      if (ids && !slots.some(slot => typeof slot.exerciseId === "string" && ids.has(slot.exerciseId))) return [];
      const review = trialReviewSnapshotSchema.safeParse(object(row.proposal).reviewedOutcome);
      const evidence = review.success ? review.data.volume : null;
      return compact(row.proposal, row.decidedAt!, row.updatedAt).map(base => ({ ...base, muscle: row.sourceDecision?.targetMuscleName,
        muscleId: row.sourceDecision?.targetMuscleId, exerciseChanges: slots.slice(0, 3).map(slot => `${slot.exercise}: ${slot.before} → ${slot.after}`),
        evidence: evidence ? { planned: evidence.planned, before: evidence.before, after: evidence.after,
          comparisons: evidence.comparisons.slice(0, 2), cautions: evidence.cautions.slice(0, 3) } : null }));
    }).slice(0, maximum),
    workoutAddOns: weeklySessions.flatMap(session => {
      const marker = readAdaptiveFinish(session.prescriptionSummary);
      if (!marker?.done || !session.completedAt || session.completedAt > at) return [];
      const logged = session.exercises.find(exercise => exercise.exerciseId === marker.exerciseId &&
        exercise.exerciseChoiceIntent === "TEMPORARY" && exercise.sets.length > 0);
      if (!logged) return [];
      return [{ date: helsinkiDate(session.performedAt), kind: marker.kind, exercise: logged.exercise.name,
        setsCompleted: marker.done, creditedTransfer: marker.credited ?? 0, symptoms: logged.painFlag || logged.sets.some(set => set.painFlag),
        scope: "Logged delivery and immediate symptoms; not a persistent dose change or proof of recovery." }];
    }).slice(0, maximum),
    weeklySwaps: weeklyChanges.flatMap(({ change, occurrenceId, approvedAt }) => {
      const session = weeklySessions.find(row => weeklyOccurrenceFromSummary(row.prescriptionSummary) === occurrenceId &&
        row.performedAt >= approvedAt && row.completedAt && row.completedAt <= at);
      if (!session || (ids && !ids.has(change.toExerciseId) && !ids.has(change.fromExerciseId))) return [];
      const logged = session.exercises.find(row => row.exerciseId === change.toExerciseId && row.sets.length && row.exerciseChoiceIntent !== "ONE_OFF_EQUIVALENT");
      return [{ date: helsinkiDate(session.performedAt), fromExerciseId: change.fromExerciseId, toExerciseId: change.toExerciseId,
        exercise: logged?.exercise.name ?? null, basis: change.basis, reason: change.reason.slice(0, 180),
        delivered: Boolean(logged), sets: logged?.sets.length ?? 0, symptoms: logged ? logged.painFlag || logged.sets.some(set => set.painFlag) : null,
        scope: "One scheduled exposure only; absence of a pain flag is not proof of tolerance or better growth." }];
    }).slice(0, maximum),
    nutrition: nutrition.flatMap(row => {
      const details = object(row.details);
      const adherence = trialAdherence.safeParse(details.trialAdherence).data;
      const assessment = trialReview.safeParse(details.trialReview).data;
      return compact(details, row.createdAt, row.createdAt).map(base => ({
        ...base, change: typeof details.summary === "string" ? details.summary.slice(0, 200) : "",
        adherence: adherence ? { status: adherence.status, followed: adherence.followed, opportunities: adherence.opportunities, unit: adherence.unit } : null,
        review: assessment ? { verdict: assessment.verdict, assessment: assessment.assessment.slice(0, 250) } : null,
      }));
    }).sort((a, b) => b.reviewedAt.localeCompare(a.reviewedAt)).slice(0, maximum),
  };
}
