import assert from "node:assert/strict";
import { createFollowUp, followUpFromForm, followUpSchema, volumeFollowUpExpectation } from "../lib/coaching/decision-follow-up";
const form = new FormData();
form.set("reason", "Worth testing");
form.set("days", "8");
form.append("evidence", "Performance");
const selected = createFollowUp(followUpFromForm(form), "2026-12-29", {
  days: 14, expected: volumeFollowUpExpectation("More side-delt work"), evidence: ["Completed training"],
});
assert.equal(selected.dueOn, "2027-01-06");
assert.deepEqual(selected.evidence, ["Performance"]);
assert.match(selected.expected, /More side-delt work/);
assert(followUpSchema.safeParse(selected).success);
assert.equal(createFollowUp({}, "2026-12-29", { days: 14, mode: "DEFERRED", expected: "Revisit", evidence: [] }).mode, "DEFERRED");
form.set("days", "0");
assert.throws(() => followUpFromForm(form));
console.log("Decision follow-up defaults, edited criteria, dates and validation passed.");
