import { PageHeader } from "@/components/ui/PageHeader";
import { WorkoutLogger } from "@/components/workouts/WorkoutLogger";
import { getWorkoutLoggerData } from "@/lib/server/workouts";

export const maxDuration = 300;

type PageProps = {
  searchParams: Promise<{
    programId?: string;
    templateId?: string;
    sessionId?: string;
    occurrenceId?: string;
    planSource?: string;
    weeklyChanged?: string;
    adaptiveLocked?: string;
  }>;
};

export default async function LogPage({ searchParams }: PageProps) {
  const params = await searchParams;
  const data = await getWorkoutLoggerData(params);
  return (
    <div className="space-y-5">
      <PageHeader title="Train" />
      {params.weeklyChanged ? <p role="status" className="text-sm text-amber-200">The weekly workout changed or is reserved for a move. Open the current plan or finish the active workout first.</p> : null}
      {params.adaptiveLocked ? <p role="status" className="text-sm text-amber-200">These sets are linked to work already moved in the weekly plan.</p> : null}
      <WorkoutLogger data={data} />
    </div>
  );
}
