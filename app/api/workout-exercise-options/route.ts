import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/lib/auth/user";
import { prisma } from "@/lib/db/prisma";
import { activeExerciseWhere } from "@/lib/server/exercise-catalog-policy";

export async function GET(request: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: "Sign in to search exercises." }, { status: 401 });
  const params = request.nextUrl.searchParams;
  const input = z.object({ movement: z.string().uuid().optional(), query: z.string().trim().max(80) })
    .safeParse({ movement: params.get("movement") ?? undefined, query: params.get("q") ?? "" });
  if (!input.success) return NextResponse.json({ error: "Invalid exercise search." }, { status: 400 });
  const { movement, query } = input.data;
  const candidates = await prisma.exercise.findMany({
    where: { ...activeExerciseWhere(user.id), ...(movement ? { movementGroupId: movement } : {}),
      ...(query ? { name: { contains: query, mode: "insensitive" } } : {}) },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    select: { id: true, name: true },
    take: 41,
  });
  return NextResponse.json({ options: candidates.slice(0, 40), hasMore: candidates.length > 40 },
    { headers: { "Cache-Control": "private, no-store" } });
}
