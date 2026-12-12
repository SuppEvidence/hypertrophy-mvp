import { analyzeCompletedWorkoutForUser } from "@/lib/server/ai-workout-analysis";
import { evaluateCoachingInterventionsAfterWorkout } from "@/lib/server/coaching-intervention-outcomes";

export async function runAutomaticPostWorkoutCoaching(
  sessionId: string,
  userId: string,
) {
  if (process.env.AUTO_WORKOUT_ANALYSIS_ENABLED !== "false") {
    try {
      await analyzeCompletedWorkoutForUser(sessionId, userId);
    } catch (error) {
      console.error("Automatic workout analysis failed", error);
    }
  }

  try {
    await evaluateCoachingInterventionsAfterWorkout(userId, sessionId);
  } catch (error) {
    console.error("Coaching intervention follow-up failed", error);
  }
}
