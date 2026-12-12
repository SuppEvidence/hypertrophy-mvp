import { redirect } from "next/navigation";

export default async function LegacyMesocycleReview({ searchParams }: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;
  redirect(`/plan/blocks?tab=next${error ? `&error=${encodeURIComponent(error)}` : ""}#next-block-review`);
}
