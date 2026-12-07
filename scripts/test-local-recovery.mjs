import assert from "node:assert/strict";
import Module from "node:module";
import path from "node:path";
import { build } from "esbuild";
import { readFileSync } from "node:fs";
const user = "11111111-1111-4111-8111-111111111111",
  issue = "22222222-2222-4222-8222-222222222222";
const state = {
  issues: new Map(),
  checkins: [],
  activities: new Map(),
  metrics: [],
  writes: 0,
};
const db = {
  localRecoveryIssue: {
    findUnique: async ({ where }) => state.issues.get(where.id) ?? null,
    create: async ({ data }) => {
      state.issues.set(data.id, { ...data });
      state.writes++;
    },
    updateMany: async ({ where, data }) => {
      const row = state.issues.get(where.id);
      if (row.userId === where.userId && row.observedAt <= where.observedAt.lte)
        Object.assign(row, data);
      state.writes++;
    },
    findMany: async ({ where }) =>
      [...state.issues.values()].filter(
        (row) =>
          row.userId === where.userId &&
          !row.resolvedAt &&
          row.observedAt <= where.observedAt.lte,
      ),
  },
  localRecoveryCheckin: {
    upsert: async ({ create }) => {
      state.checkins.push(create);
      state.writes++;
    },
    findMany: async () => [],
  },
  dailyActivity: {
    upsert: async ({ where, create, update }) => {
      assert.equal(where.userId_date.userId, user);
      const k = create.date.toISOString().slice(0, 10);
      state.activities.set(k, { ...create, ...update });
      state.writes++;
    },
    findMany: async () => [],
  },
  metricLog: {
    findFirst: async () => null,
    create: async ({ data }) => {
      state.metrics.push(data);
      state.writes++;
      return { id: "metric-id", ...data };
    },
    findMany: async () => [],
  },
  exercise: { findFirst: async () => ({ id: "exercise" }) },
  workoutSessionExercise: { findFirst: async () => null },
  $transaction: async (fn) => fn(db),
};
globalThis.__recoveryTest = { db, user };
const bundled = await build({
  stdin: {
    contents: `export * from './lib/recovery/model'; export * from './lib/recovery/dates'; export * from './lib/metrics/fatigue'; export * from './lib/server/local-recovery'; export * from './lib/server/metrics'; export * from './lib/server/activity'; export {saveExerciseLocalReport} from './lib/server/exercise-pain';`,
    resolveDir: process.cwd(),
    loader: "ts",
  },
  platform: "node",
  format: "cjs",
  bundle: true,
  write: false,
  packages: "external",
  metafile: true,
  plugins: [
    {
      name: "offline",
      setup(b) {
        b.onResolve(
          {
            filter:
              /^(server-only|.*effective-exercise-data|@\/lib\/db\/prisma|@\/lib\/auth\/user|next\/cache|next\/navigation)$/,
          },
          ({ path }) => ({ path, namespace: "mock" }),
        );
        b.onLoad({ filter: /.*/, namespace: "mock" }, ({ path: p }) => ({
          loader: "js",
          contents:
            p === "server-only"
              ? ""
              : p.includes("effective-exercise-data")
                ? "export const getUserExercisePrisma=()=>globalThis.__recoveryTest.db"
                : p.includes("/db/prisma")
                  ? "export const prisma=globalThis.__recoveryTest.db"
                  : p.includes("/auth/user")
                    ? "export const requireUserId=async()=>globalThis.__recoveryTest.user"
                    : p === "next/cache"
                      ? "export const revalidatePath=()=>{}"
                      : "export const redirect=()=>{}",
        }));
      },
    },
  ],
});
assert(
  !Object.keys(bundled.metafile.inputs).some((p) =>
    p.includes("lib/ai/openai"),
  ),
  "Reporting has no provider/model dependency",
);
const filename = path.resolve("scripts/local-recovery-test.cjs");
const mod = new Module(filename);
mod.filename = filename;
mod.paths = Module._nodeModulePaths(path.dirname(filename));
mod._compile(bundled.outputFiles[0].text, filename);
const api = mod.exports;
const entry = {
  issueId: issue,
  location: "QUADS",
  side: "BOTH",
  sensation: "MUSCLE_SORENESS",
  timing: "NEXT_MORNING",
  trend: "NEW",
  impact: "NORMAL",
  warmup: "NOT_TESTED",
  laterResponse: "UNKNOWN",
  exerciseId: null,
  context: "NEW_EXERCISE",
  note: "",
};
assert.equal(api.localSignal(entry), "OBSERVE_MUSCLE_RESPONSE");
assert.equal(
  api.localSignal({ ...entry, sensation: "LOCAL_ACHE", trend: "RECURRING" }),
  "CLARIFY_OR_MONITOR",
);
assert.equal(
  api.localSignal({
    ...entry,
    warmup: "SETTLES",
    laterResponse: "WORSE_LATER",
  }),
  "REVIEW_PROVOKING_MOVEMENT",
  "Warming up does not clear delayed worsening",
);
assert.equal(
  api.localSignal({ ...entry, impact: "ALTERED_EXECUTION" }),
  "REVIEW_PROVOKING_MOVEMENT",
);
assert.equal(
  api.calculateFatigueSummary({ sorenessJointIrritation: 5 }).score,
  null,
  "Local soreness alone is not systemic fatigue",
);
assert.equal(
  api.calculateFatigueSummary({ sleepDuration: 8, sorenessJointIrritation: 5 })
    .score,
  0,
);
assert(
  !api.localReportSchema.safeParse({
    status: "NOTHING_TO_REPORT",
    entries: [entry],
  }).success,
);
assert(
  !api.localReportSchema.safeParse({
    status: "REPORTED",
    entries: [entry, entry],
  }).success,
);
assert.equal(api.readReport(null).status, "UNKNOWN");
await api.persistLocalReport(
  db,
  user,
  { status: "REPORTED", entries: [entry] },
  "DAILY",
  "morning",
  new Date("2026-10-29T06:00:00Z"),
);
await api.persistLocalReport(
  db,
  user,
  { status: "NOTHING_TO_REPORT", entries: [] },
  "DAILY",
  "next",
  new Date("2026-10-30T06:00:00Z"),
);
assert.equal(
  state.issues.get(issue).resolvedAt,
  null,
  "Nothing-to-report does not resolve open issue",
);
const before = state.writes;
await api.persistLocalReport(
  db,
  user,
  { status: "UNKNOWN", entries: [] },
  "DAILY",
  "skip",
  new Date(),
);
assert.equal(state.writes, before, "Skipped report has no effect");
await api.persistLocalReport(
  db,
  user,
  { status: "REPORTED", entries: [{ ...entry, trend: "RESOLVED" }] },
  "DAILY",
  "resolve",
  new Date("2026-10-30T07:00:00Z"),
);
assert(state.issues.get(issue).resolvedAt);
await api.persistLocalReport(
  db,
  user,
  { status: "REPORTED", entries: [entry] },
  "DAILY",
  "old",
  new Date("2026-10-28T06:00:00Z"),
);
assert(
  state.issues.get(issue).resolvedAt,
  "Backdated report cannot reopen newer resolved state",
);
await assert.rejects(
  api.persistLocalReport(
    db,
    "other-user",
    { status: "REPORTED", entries: [entry] },
    "DAILY",
    "bad",
    new Date(),
  ),
  /Issue not found/,
);
assert.equal(api.shiftDay("2026-03-01", -1), "2026-02-28");
assert.equal(api.shiftDay("2024-03-01", -1), "2024-02-29");
assert.equal(api.validDay("2026-02-30"), false);
assert.equal(
  api.activityToday(new Date("2026-10-31T23:30:00Z")),
  "2026-11-01",
  "Helsinki date at UTC midnight boundary",
);
assert.deepEqual(
  api.stepSummary(
    [
      { date: "2026-10-30", steps: 10000 },
      { date: "2026-10-29", steps: 0 },
      { date: "2026-10-31", steps: 500 },
    ],
    "2026-10-31",
  ),
  {
    from: "2026-10-24",
    through: "2026-10-30",
    recordedDays: 2,
    expectedDays: 7,
    average: 5000,
  },
  "Zero is recorded; missing and current day are excluded",
);
let f = new FormData();
f.set("activityDate", "2026-10-30");
f.set("activitySteps", "12000");
await api.saveDailySteps(f);
assert.equal(state.activities.get("2026-10-30").steps, 12000);
assert.equal(
  state.metrics.length,
  0,
  "Steps-only edit must not create/overwrite recovery metrics",
);
f.set("activitySteps", "");
await api.saveDailySteps(f);
assert.equal(
  state.activities.get("2026-10-30").steps,
  12000,
  "Blank keeps existing steps",
);
f.set("activitySteps", "-1");
await assert.rejects(api.saveDailySteps(f));
f = new FormData();
f.set("loggedAt", "2026-10-31");
f.set("clientToday", "2026-10-31");
f.set("intent", "complete");
f.set("bodyweight", "75");
f.set("activityDate", "2026-10-30");
f.set("activitySteps", "11000");
f.set(
  "localReport",
  JSON.stringify({
    status: "REPORTED",
    entries: [{ ...entry, issueId: "33333333-3333-4333-8333-333333333333" }],
  }),
);
await api.createMetricLog(f);
assert.equal(state.metrics.length, 1);
assert.equal(Number(state.metrics[0].bodyweight), 75);
assert.equal(state.metrics[0].steps, null);
assert.equal(
  state.activities.get("2026-10-30").steps,
  11000,
  "Yesterday steps assigned to yesterday",
);
assert(
  state.issues.has("33333333-3333-4333-8333-333333333333"),
  "Completed morning report available immediately",
);
const count = state.checkins.length;
f.set("intent", "draft");
f.set(
  "localReport",
  JSON.stringify({
    status: "REPORTED",
    entries: [{ ...entry, issueId: "44444444-4444-4444-8444-444444444444" }],
  }),
);
await api.createMetricLog(f);
assert.equal(state.checkins.length, count, "Draft symptom is not published");
assert(!state.issues.has("44444444-4444-4444-8444-444444444444"));
assert.equal(
  (
    await api.saveExerciseLocalReport("other-user-exposure", {
      status: "REPORTED",
      entries: [entry],
    })
  ).ok,
  false,
  "Workout reporting checks exposure ownership",
);
for (const file of [
  "prisma/migrations/20261031100000_local_recovery_activity/migration.sql",
]) {
  const sql = readFileSync(file, "utf8");
  for (const table of [
    "daily_activities",
    "local_recovery_issues",
    "local_recovery_checkins",
  ])
    assert(sql.includes(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY`));
  assert(sql.includes("FROM PUBLIC, anon, authenticated"));
}
console.log(
  "PASS local triage, unknown/resolved semantics, history ordering/ownership, dated steps, zero/missing data, morning/draft separation, no AI calls, migration access controls (offline mocks).",
);

const exerciseId = "55555555-5555-4555-8555-555555555555";
db.workoutSessionExercise.findFirst = async () => ({ exerciseId });
const metricsBefore = state.metrics.length;
assert(
  (
    await api.saveExerciseLocalReport("owned-exposure", {
      status: "REPORTED",
      entries: [{ ...entry, issueId: "66666666-6666-4666-8666-666666666666" }],
    })
  ).ok,
);
assert.equal(
  state.issues.get("66666666-6666-4666-8666-666666666666").latest.exerciseId,
  exerciseId,
);
assert.equal(
  state.metrics.length,
  metricsBefore,
  "Workout symptom save is separate from daily metric writes",
);
db.workoutSessionExercise.findMany = async () => [
  {
    exerciseId,
    exerciseChoiceIntent: "ONE_OFF_EQUIVALENT",
    session: { performedAt: new Date("2026-10-30T06:00:00Z") },
    exercise: {
      name: "Quad exercise",
      primaryMuscles: [{ muscle: { name: "Quads" } }],
    },
  },
];
db.$queryRaw = async (strings, ...values) => {
  assert.match(strings.join("?"), /EXISTS/);
  assert(values.includes(user));
  return [];
};
const context = await api.getLocalRecoveryContext(
  user,
  new Date(),
);
assert(context.active.length);
assert.equal(
  context.recentExerciseContext[0].hasRecordedExposureBeforeLastSevenDays,
  false,
);
assert.match(
  context.recentExerciseContext[0].interpretation,
  /Temporary alternative/,
);
const historical = await api.getLocalRecoveryContext(
  user,
  new Date("2026-10-29T12:00:00Z"),
  true,
);
assert.equal(
  historical.active.length,
  0,
  "Historical analysis excludes current issue snapshots",
);
db.dailyActivity.findMany = async () => [
  { date: new Date("2026-10-30"), steps: 12000 },
  { date: new Date("2026-10-31"), steps: 999 },
];
db.metricLog.findMany = async () => [
  { loggedAt: new Date("2026-10-30T12:00Z"), steps: 9000 },
  { loggedAt: new Date("2026-10-29T12:00Z"), steps: 0 },
];
const activity = await api.getActivityContext(user, "2026-10-31");
assert.equal(activity.rollingSevenDays.average, 6000);
assert.equal(activity.rollingSevenDays.recordedDays, 2);
assert.equal(activity.completedDays.length, 2);
assert.equal(
  activity.editableDays.length,
  3,
  "Today remains editable but excluded from completed averages",
);
console.log(
  "PASS shared coach context, temporary alternative interpretation, historical isolation and legacy/new activity precedence.",
);
