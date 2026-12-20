"use server";

import { Prisma } from "@prisma/client";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { requireUserId } from "@/lib/auth/user";
import { prisma } from "@/lib/db/prisma";
import { getUserExercisePrisma } from "./effective-exercise-data";
import { activeExerciseWhere } from "./exercise-catalog-policy";
import { getActiveLocalIssues } from "./local-recovery";
import { loadCompletedWeekSessions } from "./completed-week-evidence";
import { completedWeekBaseline } from "@/lib/coaching/weekly-coach-baseline";
import { approvedWeekDose } from "@/lib/coaching/weekly-coach-dose";
import { coachedWeek, helsinkiDate } from "@/lib/coaching/weekly-coach-calendar";
import { parseMissedOccurrenceIds, parseWeeklyCoachPlan, weeklyOccurrenceFromSummary } from "@/lib/coaching/weekly-coach-runtime";
import { adaptiveTrialDose, finishChoiceSchema, readAdaptiveFinish, spacingAllowsMove, summaryObject, type FinishChoice } from "@/lib/coaching/adaptive-finish";
import { bodybuildingTargetWhere } from "@/lib/muscles/bodybuilding-targets";
import { weeklyDoseBand } from "@/lib/coaching/weekly-adaptation";
import { isOneOffAlternative } from "@/lib/workouts/one-off-alternative";
import { designExcludedExerciseIds } from "@/lib/mesocycle-design/handoff";
import { localSignal, readReport } from "@/lib/recovery/model";

const dbId = z.string().uuid();
const elapsedDays = (later: string, earlier: string) => (Date.parse(later) - Date.parse(earlier)) / 86_400_000;
type OptionDetails = { name: string; minutes: number; reason: string; release: boolean };
type MoveOption = Extract<FinishChoice, { kind: "MOVE" }> & OptionDetails & { from: string };
type TrialOption = Extract<FinishChoice, { kind: "TRIAL" }> & OptionDetails & { from?: never };
type Option = MoveOption | TrialOption;

const unavailable = (reason: string, minutesLeft: number | null = null) => ({ reason, minutesLeft });

async function buildOptions(userId: string, sessionId: string) {
  const now = new Date();
  const week = coachedWeek(now);
  const data = getUserExercisePrisma(userId);
  const select = {
    id: true, performedAt: true, programId: true, mesocycleId: true, prescriptionSummary: true, updatedAt: true,
    exercises: { select: { id: true, sortOrder: true, exerciseId: true, painFlag: true, exerciseChoiceIntent: true,
      sets: { select: { id: true, isCompleted: true, painFlag: true, setTypeId: true } } } },
  } satisfies Prisma.WorkoutSessionSelect;
  const session = await data.workoutSession.findFirst({
    where: { id: sessionId, userId, status: "DRAFT", performedAt: { gte: week.start, lt: week.end } }, select,
  });
  const occurrenceId = weeklyOccurrenceFromSummary(session?.prescriptionSummary);
  if (!session || !occurrenceId || helsinkiDate(session.performedAt) !== week.today)
    return unavailable("This check is only available for today’s active workout from an approved weekly plan.");
  if (readAdaptiveFinish(session.prescriptionSummary))
    return unavailable("You’ve already added an adjustment to this workout.");
  if (session.exercises.some(item => item.painFlag || item.sets.some(set => set.painFlag)))
    return unavailable("Discomfort was logged in this workout, so the app is holding off on moving or adding work.");
  if (session.exercises.some(item => isOneOffAlternative(item.exerciseChoiceIntent)))
    return unavailable("This workout includes a one-off equivalent without a specific library exercise, so the app is keeping the rest of the week as planned.");
  if (!session.exercises.length || session.exercises.some(item => !item.sets.length || item.sets.some(set => !set.isCompleted)))
    return unavailable("The app still sees unfinished work in this session.");

  const record = await data.weeklyCoachPlan.findFirst({
    where: { userId, programId: session.programId, weekStart: week.dbWeekStart, status: "APPROVED" },
  });
  const plan = record && (parseWeeklyCoachPlan(record.allocation) ?? parseWeeklyCoachPlan(record.proposal));
  const current = plan?.workouts.find(day => day.id === occurrenceId);
  if (!record || !plan || !current || record.mesocycleId !== session.mesocycleId)
    return unavailable("This workout no longer matches an approved weekly plan.");
  const summary = summaryObject(session.prescriptionSummary);
  const preWorkoutBudget = Number(summaryObject(summary.preWorkoutCoach).availableMinutes ?? current.durationMinutes);
  const budget = Math.min(current.durationMinutes, Number.isFinite(preWorkoutBudget) ? preWorkoutBudget : current.durationMinutes);
  const minutesLeft = Math.floor(budget - (+now - +session.performedAt) / 60_000);
  const finishMinutes = (sets: number) => 4 + 3 * sets;
  const currentSetCount = session.exercises.reduce((total, item) => total + item.sets.length, 0);
  const minimumMinutes = finishMinutes(1) + 3;
  if (minutesLeft < minimumMinutes)
    return unavailable(minutesLeft <= 0 ? "You’ve reached this workout’s time budget." :
      `About ${minutesLeft} min left; the smallest add-on needs about ${minimumMinutes} min including setup and a buffer.`, minutesLeft);
  if (currentSetCount >= 36 || session.exercises.length >= 16)
    return unavailable("This workout has reached its set or exercise limit.", minutesLeft);

  const [weekSessions, completed, block, metrics, issues, checkin, phase, setTypes] = await Promise.all([
    data.workoutSession.findMany({
      where: { userId, performedAt: { gte: week.start, lt: week.end } },
      select: { id: true, status: true, prescriptionSummary: true },
    }),
    loadCompletedWeekSessions(userId, new Date(+week.start - 7 * 86_400_000), week.end),
    session.mesocycleId ? data.programMesocycle.findFirst({
      where: { id: session.mesocycleId, userId, isArchived: false },
      select: { phase: true, approvedDesign: true, musclePriorities: { where: { muscle: bodybuildingTargetWhere }, select: {
        muscleId: true, priority: true, coachTargetWeeklySets: true, rangeMinimumSets: true, rangeMaximumSets: true,
        muscle: { select: { name: true } },
      } } },
    }) : Promise.resolve(null),
    data.metricLog.findFirst({ where: { userId, isDraft: false, loggedAt: { lte: now, gte: new Date(+now - 36 * 3_600_000) } },
      orderBy: { loggedAt: "desc" }, select: { readiness: true, manualFatigue: true } }),
    getActiveLocalIssues(userId, now),
    data.localRecoveryCheckin.findFirst({ where: { userId, observedAt: { lte: now, gte: new Date(+now - 36 * 3_600_000) } },
      orderBy: { observedAt: "desc" }, select: { report: true } }),
    data.energyPhase.findFirst({ where: { userId, startDate: { lte: new Date(`${week.today}T00:00:00Z`) } },
      orderBy: { startDate: "desc" }, select: { phase: true } }),
    data.setType.findMany({ where: { isActive: true, OR: [{ userId }, { userId: null }] },
      select: { id: true, slug: true, multiplier: true, isIntensifier: true } }),
  ]);
  if (weekSessions.some(row => row.status === "DRAFT" && row.id !== sessionId))
    return unavailable("Another workout is still open this week, so the remaining work can’t be counted reliably yet.", minutesLeft);
  if ((metrics?.readiness != null && metrics.readiness < 3) || (metrics?.manualFatigue ?? 0) >= 4)
    return unavailable("Your recent check-in shows low readiness or high fatigue, so the app is keeping this workout as planned.", minutesLeft);

  const locked = new Set([...parseMissedOccurrenceIds(record.missedIds), ...weekSessions.flatMap(row => {
    const id = weeklyOccurrenceFromSummary(row.prescriptionSummary);
    return id ? [id] : [];
  })]);
  const future = plan.workouts.filter(day => day.date > week.today && !locked.has(day.id));
  const remaining = plan.workouts.filter(day => !locked.has(day.id));
  if (!checkin || readReport(checkin.report).status === "UNKNOWN")
    return unavailable("There’s no recent local recovery check-in to support a change today.", minutesLeft);
  const excluded = new Set(designExcludedExerciseIds(block?.approvedDesign));
  const distinct = new Set(session.exercises.map(item => item.exerciseId));
  const normal = setTypes.find(row => row.slug === "normal" && !row.isIntensifier && Number(row.multiplier) === 1);
  const recentSince = new Date(+now - 42 * 86_400_000);
  const trialHistoryWhere = {
    painFlag: false, OR: [{ exerciseChoiceIntent: null }, { exerciseChoiceIntent: { notIn: ["TEMPORARY", "ONE_OFF_EQUIVALENT"] } }],
    session: { userId, status: "COMPLETED", performedAt: { gte: recentSince, lt: now } },
  } satisfies Prisma.WorkoutSessionExerciseWhereInput;
  const enoughRecovery = metrics?.readiness != null && metrics.readiness >= 4 && (metrics.manualFatigue ?? 0) <= 2;
  const phaseAllowsTrial = block?.phase === "PUSH" && phase != null && phase.phase !== "CUTTING";
  const lookForTrial = Boolean(normal && enoughRecovery && phaseAllowsTrial);
  // An approved early session next week can constrain spacing, but its sets never count toward this week’s range.
  const nextPlanRecord = lookForTrial && elapsedDays(helsinkiDate(week.end), week.today) < 2
    ? await data.weeklyCoachPlan.findFirst({ where: { userId, programId: session.programId, weekStart: coachedWeek(week.end).dbWeekStart, status: "APPROVED" },
        select: { allocation: true, proposal: true, missedIds: true } }) : null;
  const nextPlan = nextPlanRecord && (parseWeeklyCoachPlan(nextPlanRecord.allocation) ?? parseWeeklyCoachPlan(nextPlanRecord.proposal));
  const nextNear = nextPlan?.workouts.filter(day => elapsedDays(day.date, week.today) < 2 &&
    !parseMissedOccurrenceIds(nextPlanRecord?.missedIds).includes(day.id)) ?? [];
  const allIds = [...new Set([...remaining, ...nextNear].flatMap(day => day.items.map(item => item.exerciseId)))];
  const catalog = await data.exercise.findMany({ where: { AND: [activeExerciseWhere(userId), { OR: [
    { id: { in: allIds } },
    ...(lookForTrial ? [{ sessionExercises: { some: trialHistoryWhere } }] : []),
  ] }] },
    select: { id: true, name: true, movementGroupId: true, defaultMinReps: true, defaultMaxReps: true,
      primaryMuscles: { select: { muscleId: true, muscle: { select: { slug: true } } } },
      secondaryMuscles: { select: { muscleId: true, contributionEstimate: true, muscle: { select: { slug: true } } } },
      coachingProfiles: { where: { userId }, select: { preference: true } } } });
  // When dose accounting is incomplete, don't treat missing work as room to add more.
  const byId = new Map(catalog.map(row => [row.id, row]));
  const unknown = remaining.some(day => day.items.some(item => !byId.has(item.exerciseId)));
  const regular = new Set(setTypes.filter(row => !row.isIntensifier && Number(row.multiplier) === 1).map(row => row.id));
  const eligible = (exercise: typeof catalog[number]) => !distinct.has(exercise.id) && exercise.primaryMuscles.length > 0 &&
    !excluded.has(exercise.id) && !exercise.coachingProfiles.some(row => row.preference === "AVOID");
  const candidates = future.flatMap(day => day.items.flatMap(item => {
    const exercise = byId.get(item.exerciseId);
    return exercise && eligible(exercise) ? [{ day, item, exercise }] : [];
  }));
  const currentMuscles = new Set<string>();
  const actual = completedWeekBaseline(completed).sessions;
  const links = (row: typeof catalog[number]) => ({
    ...row, primaryMuscleIds: row.primaryMuscles.map(link => link.muscleId),
    secondaryMuscles: row.secondaryMuscles.map(link => ({ muscleId: link.muscleId, fraction: Number(link.contributionEstimate ?? 0) })),
  });
  const types = Object.fromEntries(setTypes.map(row => [row.id, Number(row.multiplier)]));
  const estimate = approvedWeekDose({ plan: { ...plan, workouts: remaining }, missedIds: [], startedIds: [], completedOccurrenceIds: [],
    completed: actual.filter(day => day.date >= week.weekStart), exercises: catalog.map(links), multipliers: types });
  const currentDose: Record<string, number> = {};
  // Use frozen classifications for actual work, including today's finished sets.
  const currentActual = await data.workoutSessionExercise.findMany({ where: { sessionId },
    select: { exercise: { select: { primaryMuscles: { select: { muscleId: true } },
      secondaryMuscles: { select: { muscleId: true, contributionEstimate: true } } } },
      sets: { where: { isCompleted: true }, select: { setType: { select: { multiplier: true } } } } } });
  for (const row of currentActual) {
    const dose = row.sets.reduce((sum, set) => sum + Number(set.setType.multiplier), 0);
    for (const link of row.exercise.primaryMuscles) {
      currentMuscles.add(link.muscleId);
      currentDose[link.muscleId] = (currentDose[link.muscleId] ?? 0) + dose;
    }
    for (const link of row.exercise.secondaryMuscles) currentDose[link.muscleId] = (currentDose[link.muscleId] ?? 0) + dose * Number(link.contributionEstimate ?? 0);
  }
  const muscleDose = (id: string) => (estimate.completed.muscleDose[id] ?? 0) + (estimate.notCompleted.muscleDose[id] ?? 0) + (currentDose[id] ?? 0);
  const recentPain = new Set(completed.flatMap(row => row.exercises.filter(item =>
    item.painFlag || item.sets.some(set => set.painFlag)).map(item => item.exerciseId)));
  const planMuscles = (day: typeof current, id: string, omit?: string) => day.items.some(item => item.sourceSlotId !== omit &&
    byId.get(item.exerciseId)?.primaryMuscles.some(link => link.muscleId === id));
  const move: MoveOption[] = [];
  const trials: Array<TrialOption & { priority: number; gap: number; overlap: number }> = [];
  let moveBlock = { stage: 0, reason: !future.length ? "No later workout is available to move work from." :
    !candidates.length ? "No later workout has a suitable exercise that you haven’t done today." : "Recent discomfort rules out the available exercises." };
  let trialBlock = "No familiar exercise in your active library fits today’s training focus.";
  function recordMoveBlock(stage: number, reason: string) {
    if (stage > moveBlock.stage) moveBlock = { stage, reason };
  }
  function tolerable(exercise: typeof catalog[number]) {
    if (recentPain.has(exercise.id)) return false;
    const involved = [...exercise.primaryMuscles, ...exercise.secondaryMuscles].map(link => link.muscle?.slug ?? "");
    return !issues.some(issue => localSignal(issue) !== "RESOLVED" &&
      (issue.exerciseId === exercise.id || (issue.exerciseId === null &&
        (issue.location === "OTHER" || ["SHOULDER","ELBOW","WRIST_HAND","NECK_UPPER_BACK","LOW_BACK","HIP_GROIN","KNEE","ANKLE_FOOT"].includes(issue.location) ||
        involved.some(slug => slug.toUpperCase().replaceAll("-", "_").includes(issue.location))))));
  }
  const priorGap = (id: string) => Math.min(Infinity, ...actual.filter(row => row.date <= week.today && (row.muscles[id] ?? 0) >= 1)
    .map(row => elapsedDays(week.today, row.date)));
  for (const { day, item, exercise } of candidates) {
    if (!tolerable(exercise)) continue;
    const sameFocus = exercise.primaryMuscles.some(link => currentMuscles.has(link.muscleId));
    // Keep transfers small; finish with a distinct exercise, not another round of an earlier one.
    const count = minutesLeft >= finishMinutes(2) + 3 ? Math.min(2, item.sets, 36 - currentSetCount) : 1;
    const setTypeIds = item.setTypeIds.slice(-count);
    const primary = exercise.primaryMuscles.map(link => link.muscleId);
    const nearNext = primary.some(id => remaining.some(next => next.date < day.date && elapsedDays(next.date, week.today) < 2 && planMuscles(next, id)));
    const originalGap = elapsedDays(day.date, week.today);
    const sourceStillHits = primary.some(id => item.sets > count || planMuscles(day, id, item.sourceSlotId));
    const priorOpen = primary.some(id => remaining.some(prev => prev.date <= week.today && planMuscles(prev, id)));
    const capacity = primary.every(id => (currentDose[id] ?? 0) + count <= 6);
    if (nearNext || priorOpen || !primary.every(id => spacingAllowsMove(priorGap(id), sourceStillHits ? originalGap : Infinity, originalGap))) {
      recordMoveBlock(1, "Bringing the available work forward would put exposures too close together or overlap unfinished work.");
    } else if (!capacity) {
      recordMoveBlock(2, "Moving the work would put too many sets for its target muscles into this workout.");
    } else if (setTypeIds.length !== count || !setTypeIds.every(id => regular.has(id))) {
      recordMoveBlock(3, "The later work uses a set format this check doesn’t transfer.");
    } else if (sameFocus && !sourceStillHits && originalGap >= 2) {
      recordMoveBlock(4, "Keeping the work on its original day preserves a separate exposure for a muscle you trained today.");
    } else {
      const release = day.items.length === 1 && count === item.sets;
      move.push({ kind: "MOVE", exerciseId: exercise.id, sourceDayId: day.id, sourceSlotId: item.sourceSlotId, name: exercise.name, from: day.date,
        minutes: finishMinutes(count), setTypeIds, release,
        reason: release ? "This is the only work left on that day. Logging it here can free the day without adding weekly volume."
          : "Bring planned work forward and shorten the later session. Weekly dose stays the same for sets logged in the same format." });
    }
  }
  if (!phaseAllowsTrial) {
    trialBlock = "Your current training or nutrition phase doesn’t support an extra volume trial.";
  } else if (!enoughRecovery) {
    trialBlock = "Recent readiness and fatigue entries don’t support adding volume.";
  } else if (!normal || unknown || estimate.notCompleted.unknownItems) {
    trialBlock = "The regular set format or the full planned volume couldn’t be verified.";
  } else {
    const goals = (block?.musclePriorities ?? []).map(goal => ({
      muscleId: goal.muscleId, priority: goal.priority, preferred: Number(goal.coachTargetWeeklySets),
      upper: weeklyDoseBand(Number(goal.coachTargetWeeklySets), Number(goal.rangeMinimumSets), Number(goal.rangeMaximumSets)).upper,
      name: goal.muscle.name,
    }));
    const maxSets = minutesLeft >= finishMinutes(2) + 3 && currentSetCount <= 34 ? 2 : 1;
    const nearWork = [...remaining.filter(day => elapsedDays(day.date, week.today) < 2), ...nextNear];
    const unknownNearWork = nearWork.some(day => day.items.some(item => !byId.has(item.exerciseId)));
    let bestStage = 0;
    const blocked = (stage: number, reason: string) => {
      if (stage >= bestStage) { bestStage = stage; trialBlock = reason; }
    };
    for (const exercise of catalog.filter(eligible)) {
      const { primaryMuscleIds: primary, secondaryMuscles: secondary } = links(exercise);
      if (!primary.some(id => currentMuscles.has(id))) continue;
      if (!tolerable(exercise)) {
        blocked(1, "Recent discomfort rules out the relevant exercises.");
        continue;
      }
      if (unknownNearWork ||
          primary.some(id => priorGap(id) < 2 || nearWork.some(day => planMuscles(day, id)))) {
        blocked(2, "An add-on could crowd a recent or upcoming exposure for the same muscle.");
        continue;
      }
      const dose = adaptiveTrialDose({ goals, primary, secondary, trainedToday: currentMuscles,
        projected: muscleDose, today: currentDose, maxSets });
      if (!dose) {
        blocked(3, "No extra set fits both today’s workload and the projected weekly range for the muscles it would train.");
        continue;
      }
      const { target, sets } = dose;
      const name = goals.find(goal => goal.muscleId === target.muscleId)!.name;
      const projected = muscleDose(target.muscleId);
      trials.push({ kind: "TRIAL", exerciseId: exercise.id, setTypeIds: Array.from({ length: sets }, () => normal.id),
        name: exercise.name, minutes: finishMinutes(sets), release: false, priority: target.priority === "SPECIALIZE" ? 0 : 1,
        gap: target.preferred - projected, overlap: primary.length + secondary.filter(link => link.fraction > 0).length,
        reason: `${name} is projected at ${projected.toFixed(1)} effective sets. ${sets === 1 ? "One regular set brings" : "Two regular sets bring"} it to ${(projected + sets).toFixed(1)} within the existing range. The weekly plan stays as saved.` });
    }
  }
  move.sort((a, b) => Number(b.release) - Number(a.release) || b.from.localeCompare(a.from));
  trials.sort((a, b) => a.priority - b.priority || b.gap - a.gap || a.overlap - b.overlap || a.name.localeCompare(b.name));
  // One comparable regular working set per recent completed exposure, not raw tonnage.
  const trialIds = [...new Set(trials.map(row => row.exerciseId))];
  const trialHistory = trialIds.length ? await data.workoutSessionExercise.findMany({ where: {
    exerciseId: { in: trialIds }, ...trialHistoryWhere,
  }, orderBy: { session: { performedAt: "desc" } }, take: 100, select: { exerciseId: true, sessionId: true,
    sets: { where: { isCompleted: true, setTypeId: { in: [...regular] } }, orderBy: { setNumber: "asc" },
      select: { weight: true, reps: true, rir: true, painFlag: true, intensifierDetails: true } },
  } }) : [];
  const trial = trials.find(candidate => {
    const seen = new Set<string>();
    const sets = trialHistory.filter(row => row.exerciseId === candidate.exerciseId && !seen.has(row.sessionId) && seen.add(row.sessionId))
      .slice(0, 3).map(row => row.sets[0]);
    if (sets.length < 3 || sets.some(set => !set || set.painFlag || summaryObject(set.intensifierDetails).executionCompromised ||
        set.weight == null || set.reps == null || set.reps < 5 || set.rir == null || Number(set.rir) < 1)) return false;
    const [latest, ...prior] = sets;
    return prior.every(set => Math.abs(Number(latest.rir) - Number(set.rir)) <= 1 &&
      Number(latest.weight) >= Number(set.weight) && latest.reps! >= set.reps! - 1);
  });
  if (trial) trial.reason = `${trial.reason} The last three comparable logs were stable and today's recovery check supports a small trial.`.slice(0, 400);
  const options: Option[] = [...move.slice(0, 1), ...(trial ? [trial] : [])];
  if (!options.length) {
    if (trials.length) trialBlock = "Recent comparable sets don’t provide enough evidence of stable performance for an add-on.";
    return unavailable(`Move: ${moveBlock.reason} Add-on: ${trialBlock}`, minutesLeft);
  }
  return { session, record, week, occurrenceId, minutesLeft, options, catalog };
}

export async function reviewAdaptiveFinish(sessionId: string) {
  if (!dbId.safeParse(sessionId).success)
    return { minutesLeft: null, options: [] as Option[], reason: "The active workout couldn’t be found." };
  const state = await buildOptions(await requireUserId(), sessionId);
  return "options" in state
    ? { minutesLeft: state.minutesLeft, options: state.options, reason: null }
    : { ...state, options: [] as Option[] };
}

export async function acceptAdaptiveFinish(sessionId: string, choice: FinishChoice) {
  const parsed = finishChoiceSchema.safeParse(choice);
  if (!dbId.safeParse(sessionId).success || !parsed.success) return { ok: false, error: "That option is no longer available." };
  const userId = await requireUserId();
  const state = await buildOptions(userId, sessionId);
  if (!("options" in state)) return { ok: false, error: state.reason ?? "That option is no longer available." };
  const selected = state.options?.find(row => row.kind === parsed.data.kind && row.exerciseId === parsed.data.exerciseId &&
    row.sourceDayId === parsed.data.sourceDayId && row.sourceSlotId === parsed.data.sourceSlotId &&
    row.setTypeIds.join() === parsed.data.setTypeIds.join());
  if (!selected) return { ok: false, error: "Time, recovery, or the weekly plan changed. Check again or finish the workout." };
  const exercise = state.catalog.find(row => row.id === selected.exerciseId)!;
  const minReps = exercise.defaultMinReps ?? 8;
  const maxReps = Math.max(minReps, exercise.defaultMaxReps ?? 15);
  try {
    await prisma.$transaction(async tx => {
      const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM weekly_coach_plans
        WHERE id = ${state.record.id}::uuid AND user_id = ${userId}::uuid AND status='APPROVED' AND updated_at = ${state.record.updatedAt} FOR UPDATE`;
      if (!locked.length) throw new Error("ADAPTIVE_STALE");
      await tx.$queryRaw`SELECT id FROM workout_sessions WHERE id = ${sessionId}::uuid FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM workout_session_exercises WHERE session_id = ${sessionId}::uuid ORDER BY id FOR UPDATE`;
      const current = await tx.workoutSession.findFirst({ where: { id: sessionId, userId, status: "DRAFT" },
        select: { prescriptionSummary: true, exercises: { select: { id: true, exerciseId: true, painFlag: true, exerciseChoiceIntent: true,
          sets: { select: { id: true, isCompleted: true, painFlag: true, setTypeId: true } } } } } });
      const reviewedItems = new Map(state.session.exercises.map(item => [item.id, item]));
      if (!current || readAdaptiveFinish(current.prescriptionSummary) || current.exercises.length !== state.session.exercises.length ||
          current.exercises.some(item => {
            const reviewed = reviewedItems.get(item.id);
            return !reviewed || reviewed.exerciseId !== item.exerciseId || reviewed.exerciseChoiceIntent !== item.exerciseChoiceIntent ||
              item.exerciseId === selected.exerciseId || item.painFlag || isOneOffAlternative(item.exerciseChoiceIntent) ||
              !item.sets.length || item.sets.length !== reviewed.sets.length ||
              item.sets.some(set => !set.isCompleted || set.painFlag ||
                !reviewed.sets.some(old => old.id === set.id && old.setTypeId === set.setTypeId));
          })) throw new Error("ADAPTIVE_STALE");
      if (selected.kind === "MOVE") {
        const sourceStarted = await tx.workoutSession.findFirst({ where: {
          userId, programId: state.session.programId, performedAt: { gte: state.week.start, lt: state.week.end },
          prescriptionSummary: { path: ["weeklyOccurrenceId"], equals: selected.sourceDayId },
        }, select: { id: true } });
        if (sourceStarted) throw new Error("ADAPTIVE_STALE");
      }
      const item = await tx.workoutSessionExercise.create({ data: {
        sessionId, exerciseId: exercise.id, exerciseChoiceIntent: "TEMPORARY", sortOrder: 1 + Math.max(...state.session.exercises.map(row => row.sortOrder)),
        prescribedPlannedSets: selected.setTypeIds.length, basePlannedSets: 0, prescribedMinReps: minReps, prescribedMaxReps: maxReps,
        prescriptionNote: selected.reason,
        sets: { create: selected.setTypeIds.map((setTypeId, i) => ({ setTypeId, setNumber: i + 1, rir: 2 })) },
      }, select: { id: true } });
      // Invalidate any schedule edit that was prepared before this reservation.
      if (selected.kind === "MOVE") await tx.weeklyCoachPlan.update({ where: { id: state.record.id }, data: { updatedAt: new Date() } });
      await tx.workoutSession.update({ where: { id: sessionId }, data: { prescriptionSummary: {
        ...summaryObject(current.prescriptionSummary), adaptiveFinish: { ...parsed.data, reason: selected.reason, itemId: item.id, planId: state.record.id },
      } as Prisma.InputJsonValue } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if ((error instanceof Error && error.message === "ADAPTIVE_STALE") ||
        (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034")) return { ok: false, error: "The workout or weekly plan changed. Check again before adding work." };
    throw error;
  }
  revalidatePath("/log");
  return { ok: true };
}
