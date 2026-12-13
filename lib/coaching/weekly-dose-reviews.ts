import { weeklyDoseBand } from "./weekly-adaptation";

/** Explanations are for actionable allocation choices, not every anatomy link. */
export type WeeklyDoseGoal = { id: string; name: string; priority: string; target: number; lower?: number; upper?: number; total: number; directRemaining: number; hasDirectBaseline?: boolean };
export function weeklyDoseReviewProblems(goals: WeeklyDoseGoal[], reviews: { muscleId: string; reason: string }[] = []) {
  const problems: string[] = [];
  for (const goal of goals) {
    if (!["SPECIALIZE", "GROW", "MAINTAIN"].includes(goal.priority) || !Number.isFinite(goal.target) || goal.target <= 0) continue;
    if (goal.priority === "MAINTAIN" && goal.directRemaining <= 0 && !goal.hasDirectBaseline) continue;
    // Count all completed plus proposed work, including incidental contribution.
    // Incidental overshoot is not an intentional increase requiring a story.
    const { lower, upper } = weeklyDoseBand(goal.target, goal.lower, goal.upper);
    const shortfall = goal.total < lower - 0.1;
    const intentionalIncrease = goal.directRemaining > 0 && goal.total > upper + 0.1;
    if (!shortfall && !intentionalIncrease) continue;
    if (reviews.some(row => row.muscleId === goal.id && row.reason.trim())) continue;
    problems.push(`${goal.name}: ${goal.total.toFixed(1)} effective sets versus ${lower === upper ? `${goal.target.toFixed(1)} target` : `${lower.toFixed(1)}–${upper.toFixed(1)} range`} (${shortfall ? "shortfall" : "direct-work increase"}).`);
  }
  return problems;
}
export function weeklyDoseReviewError(problems: string[]) {
  return `The coach returned incomplete dose reasoning for these training goals:\n${problems.map(p => `• ${p}`).join("\n")}\nThis is an incomplete coach response, not an input error. No date, exercise or priority change is required. Your saved plan is unchanged. No automatic retry was made.`;
}
