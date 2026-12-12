import assert from "node:assert/strict";
import { photoReminder } from "../lib/physique/reminder";
const settings = { physiqueReminderOn: new Date("2026-12-27"), physiqueReminderAnchor: new Date("2026-12-10") };
assert.deepEqual(photoReminder("2026-12-10", 14, settings), { dueOn: "2026-12-27", rescheduled: true });
assert.deepEqual(photoReminder("2026-12-22", 14, settings), { dueOn: "2027-01-05", rescheduled: false });
assert.deepEqual(photoReminder(null, null, { ...settings, physiqueReminderAnchor: null }), { dueOn: "2026-12-27", rescheduled: true });
assert.deepEqual(photoReminder("2026-12-10", 14, null), { dueOn: "2026-12-24", rescheduled: false });
