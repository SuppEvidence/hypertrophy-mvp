import assert from "node:assert/strict";
import { weeklyDoseReviewProblems as check, weeklyDoseReviewError } from "../lib/coaching/weekly-dose-reviews";
const goal = { id: "quads", name: "Quads", priority: "GROW", target: 12, total: 12, directRemaining: 8 };
assert.deepEqual(check([goal]), [], "Routine attainment needs no AI review row");
assert.deepEqual(check([{...goal,id:"teres",priority:"INDIRECT_ONLY",total:0}]), [], "Incidental muscle omissions never block planning");
assert.deepEqual(check([{...goal,target:0,total:0}]), []);
assert.deepEqual(check([{...goal,total:15,directRemaining:0}]), [], "Incidental or already-completed overshoot needs no invented rationale");
assert.equal(check([{...goal,total:8}]).length,1,"Real shortfall still requires explanation");
assert.equal(check([{...goal,total:15}]).length,1,"Intentional direct-work increase needs explanation");
assert.deepEqual(check([{...goal,total:8}],[{muscleId:"quads",reason:"Limited to two available days; 4 effective sets remain unmet."}]),[]);
assert.equal(check([{...goal,priority:"MAINTAIN",total:6}]).length,1,"Maintenance trial still needs reasoning");
const problems=check([{...goal,total:8},{...goal,id:"chest",name:"Chest",total:7}],[{muscleId:"other",reason:"Unrelated explanation"}]);
assert.equal(problems.length,2);assert(weeklyDoseReviewError(problems).includes("Quads"));assert(weeklyDoseReviewError(problems).includes("Chest"));
assert(weeklyDoseReviewError(problems).includes("not an input error"));
assert.deepEqual(check([{...goal,total:11.95}]),[],"Rounding tolerance");
console.log("Weekly dose review: routine/incidental omissions, true deviations, collective errors and maintenance reasoning passed.");

assert.deepEqual(check([{...goal,priority:"MAINTAIN",total:3,directRemaining:0}]),[],"Unplanned incidental maintenance is not volume debt");
assert.equal(check([{...goal,priority:"MAINTAIN",total:3,directRemaining:0,hasDirectBaseline:true}]).length,1,"Removing baseline primary work remains reviewable");
