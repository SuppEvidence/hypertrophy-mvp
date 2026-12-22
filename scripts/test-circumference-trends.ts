import assert from "node:assert/strict";
import { circumferenceSeries, maskExcludedCircumferences, summarizeCircumferenceSeries } from "../lib/coaching/circumference-trends";
import { summarizeIntraMesocycleCircumferences } from "../lib/coaching/intra-mesocycle-circumferences";

const reading = (date: string, thighs: number, checkinData?: unknown) =>
  ({ id: date, loggedAt: new Date(date), logType: "MESOCYCLE_CHECKIN", thighs, arms: 400, checkinData });
const a = reading("2026-10-01", 590), b = reading("2026-10-15", 612), c = reading("2026-10-29", 592);
const series = (rows: ReturnType<typeof reading>[]) => circumferenceSeries(rows, "thighs");
assert.equal(series([a, b, c])[1].flag, "SPIKE");
assert.equal(summarizeCircumferenceSeries(series([a, b, c])).direction, "REVIEW");
assert.equal(series([a, reading("2026-10-15", 591), { ...b, id: c.id, loggedAt: c.loggedAt }])[2].flag, "PROVISIONAL");
assert.equal(summarizeCircumferenceSeries(series([a, c])).direction, "TOO_FEW");
assert.equal(summarizeCircumferenceSeries(series([a, reading(b.id, 596), reading(c.id, 603)])).direction, "UP");
const reviewed = { ...b, checkinData: { circumferenceReview: { thighs: { status: "EXCLUDED", mm: 612 } }, report: { status: "OK" } } };
assert.equal(series([a, reviewed, c])[1].review, "EXCLUDED");
assert.equal(summarizeCircumferenceSeries(series([a, reviewed, c])).delta, 2);
assert.equal(maskExcludedCircumferences(reviewed).thighs, null);
assert.equal(maskExcludedCircumferences(reviewed).arms, 400);
assert.equal(reviewed.thighs, 612);
assert.equal(maskExcludedCircumferences({ ...reviewed, thighs: 593 }).thighs, 593, "A correction does not inherit the excluded value's status");
const verified = { ...b, checkinData: { circumferenceReview: { thighs: { status: "VERIFIED", mm: 612 } } } };
assert.equal(series([a, verified, c])[1].flag, null);
const summary = summarizeIntraMesocycleCircumferences({ logs: [a, reviewed, c], startDate: a.loggedAt,
  endDate: c.loggedAt, now: c.loggedAt });
assert.equal(summary.fields.find(row => row.field === "thighs")?.changeMm, 2);
assert.equal(summary.recentObservations[0].circumferencesMm.thighs, null);
assert.equal(summary.recentObservations[0].circumferencesMm.arms, 400);
console.log("Circumference trends: flags, confidence, corrections, per-field exclusions and coaching projection passed.");
