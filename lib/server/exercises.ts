"use server";

import { bodybuildingTargetWhere } from "@/lib/muscles/bodybuilding-targets";

import { getUserExercisePrisma } from "@/lib/server/effective-exercise-data";
import { readClassification } from "@/lib/coaching/exercise-classification";
import { mechanicsBasis, readMechanics } from "@/lib/coaching/exercise-mechanics";

import { activeExerciseWhere, exerciseAccessWhere, exerciseArchivedWhere } from "@/lib/server/exercise-catalog-policy";

import type { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUserId } from "@/lib/auth/user";
import { prisma } from "@/lib/db/prisma";
import { chestRegionForMovement, classifyChestPrimary } from "@/lib/coaching/chest-regions";
import { slugify } from "@/lib/data/seedCatalog";
import { exerciseSchema } from "@/lib/validations/exercise";
import { z } from "zod";
import { isEdtSetType } from "@/lib/coaching/set-type-classification";

export async function getExerciseReferenceData() {
  const userId = await requireUserId();
  const [muscles, movementGroups, setTypes, syncRows] = await Promise.all([
    prisma.muscle.findMany({ where: bodybuildingTargetWhere, orderBy: { sortOrder: "asc" } }),
    prisma.movementGroup.findMany({ orderBy: { sortOrder: "asc" } }),
    prisma.setType.findMany({ where: { isActive: true, OR: [{ userId: null }, { userId }] }, orderBy: { sortOrder: "asc" }, select: { id: true, name: true, slug: true, isIntensifier: true } }),
    prisma.exerciseCoachingProfile.findMany({ where: { userId }, select: { mechanicsRevision: true, classificationSyncedRevision: true, mechanicsProfile: true } }),
  ]);

  return { muscles, movementGroups, setTypes, pendingProfileSync: syncRows.filter(p => !!readMechanics(p.mechanicsProfile)?.acceptedAt && p.classificationSyncedRevision !== p.mechanicsRevision).length };
}

export async function listExercises(searchParams?: {
  q?: string;
  movementGroupId?: string;
  muscleId?: string;
  source?: string;
  status?: string;
}) {
  const userId = await requireUserId();
  const q = searchParams?.q?.trim();
  const movementGroupId = searchParams?.movementGroupId || undefined;
  const muscleId = searchParams?.muscleId || undefined;
  const source = searchParams?.source ?? "all";
  const status = searchParams?.status ?? "active";

  const sourceWhere =
    source === "seed"
      ? { isSeed: true, userId: null }
      : source === "custom"
        ? { userId }
        : exerciseAccessWhere(userId);

  const statusWhere =
    status === "archived"
      ? exerciseArchivedWhere(userId)
      : status === "all"
        ? {}
        : activeExerciseWhere(userId);

  const andFilters: Prisma.ExerciseWhereInput[] = [sourceWhere, statusWhere];
  if (q) {
    andFilters.push({
      OR: [
        { name: { contains: q, mode: "insensitive" } },
        { tags: { has: q } },
        { movementGroup: { name: { contains: q, mode: "insensitive" } } },
      ],
    });
  }
  if (movementGroupId) andFilters.push({ movementGroupId });



  const rows = await getUserExercisePrisma(userId).exercise.findMany({
    where: { AND: andFilters },
    orderBy: [{ isSeed: "desc" }, { name: "asc" }],
    include: {
      coachingProfiles: { where: { userId }, select: { isArchived: true, mechanicsProfile: true, mechanicsDraft: true, mechanicsRevision: true, executionSetup: true, appliedClassification: true, classificationSyncedRevision: true } },
      _count: { select: { templateExercises: { where: { template: { userId, isArchived: false } } } } },
      movementGroup: true,
      primaryMuscles: { include: { muscle: true }, orderBy: { muscle: { sortOrder: "asc" } } },
      secondaryMuscles: { include: { muscle: true }, orderBy: { muscle: { sortOrder: "asc" } } },
    },
  });
  return rows.filter(row => !muscleId || [...row.primaryMuscles, ...row.secondaryMuscles].some(m => m.muscleId === muscleId)).map((row) => {
    const profile = row.coachingProfiles[0];
    const accepted = readMechanics(profile?.mechanicsProfile);
    const draft = readMechanics(profile?.mechanicsDraft);
    const basis = mechanicsBasis(row, profile?.executionSetup ?? null);
    const mechanicsStatus = draft ? "PROPOSAL" : accepted?.acceptedAt ? (accepted.basis === basis ? "ACCEPTED" : "STALE") : "MISSING";
    return { ...row, isArchived: row.isArchived || profile?.isArchived === true, mechanicsStatus, mechanicsRevision: profile?.mechanicsRevision ?? 0, classification: readClassification(profile?.appliedClassification),
      classificationSyncPending: !!accepted?.acceptedAt && profile?.classificationSyncedRevision !== profile?.mechanicsRevision };
  });
}

export async function getExerciseForEdit(exerciseId: string) {
  const userId = await requireUserId();

  return prisma.exercise.findFirst({
    where: {
      id: exerciseId,
      ...exerciseAccessWhere(userId),
    },
    include: {
      movementGroup: true,
      primaryMuscles: { include: { muscle: true } },
      secondaryMuscles: { include: { muscle: true } },
      coachingProfiles: { where: { userId }, take: 1 },
    },
  });
}

const coachingProfileInput = z.object({
  preference: z.enum(["NEUTRAL", "PREFERRED", "AVOID"]),
  intensifierPreference: z.enum(["DEFAULT", "NONE", "ONLY_SELECTED"]),
  notes: z.string().trim().max(800),
});

export async function saveExerciseCoachingProfile(exerciseId: string, formData: FormData) {
  const userId = await requireUserId();
  const exercise = await prisma.exercise.findFirst({ where: { id: exerciseId, ...exerciseAccessWhere(userId) } });
  if (!exercise) throw new Error("Exercise not found.");
  const input = coachingProfileInput.parse({
    preference: formData.get("preference"),
    intensifierPreference: formData.get("intensifierPreference"),
    notes: String(formData.get("notes") ?? ""),
  });
  const requested = [...new Set(formData.getAll("allowedIntensifierIds").map(String))];
  const available = await prisma.setType.findMany({
    where: { id: { in: requested }, isActive: true, OR: [{ userId: null }, { userId }] },
    select: { id: true, name: true, slug: true, isIntensifier: true },
  });
  if (available.length !== requested.length || available.some((type) => !type.isIntensifier && !isEdtSetType(type))) {
    throw new Error("Select active intensifiers or EDT set types from your catalog.");
  }
  if (input.intensifierPreference === "ONLY_SELECTED" && !requested.length) throw new Error("Select at least one permitted intensifier.");
  const data = {
    preference: input.preference,
    intensifierPreference: input.intensifierPreference,
    allowedIntensifierIds: input.intensifierPreference === "ONLY_SELECTED" ? requested : [],
    notes: input.notes || null,
    lastConfirmedAt: new Date(),
  };
  await prisma.exerciseCoachingProfile.upsert({
    where: { userId_exerciseId: { userId, exerciseId } },
    create: { userId, exerciseId, ...data },
    update: data,
  });
  revalidatePath(`/exercises/${exerciseId}`);
  revalidatePath("/exercises");
}

function parseTags(value: string | undefined) {
  return (value ?? "")
    .split(",")
    .map((tag) => tag.trim())
    .filter(Boolean)
    .slice(0, 12);
}

function parseExerciseForm(formData: FormData) {
  const input = exerciseSchema.parse({
    name: formData.get("name"),
    movementGroupId: formData.get("movementGroupId"),
    tags: formData.get("tags") ?? "",
    setupNotes: formData.get("setupNotes") ?? "",
    minimumWeightIncrement: formData.get("minimumWeightIncrement") ?? "",
    isActive: formData.get("isActive") === "on",
    isArchived: formData.get("isArchived") === "on",
  });

  const primaryMuscleIds = Array.from(new Set(formData.getAll("primaryMuscleIds").map(String)));
  const secondaryMuscleIds = Array.from(new Set(formData.getAll("secondaryMuscleIds").map(String))).filter(
    (muscleId) => !primaryMuscleIds.includes(muscleId),
  );

  return { input, tags: parseTags(input.tags), primaryMuscleIds, secondaryMuscleIds };
}

async function resolveChestMuscles(movementGroupId: string, primaryMuscleIds: string[], secondaryMuscleIds: string[]) {
  const selectedIds = [...new Set([...primaryMuscleIds, ...secondaryMuscleIds])];
  const selected = await prisma.muscle.findMany({ where: { ...bodybuildingTargetWhere, id: { in: selectedIds } }, select: { id: true, accountingSlug: true } });
  if (selected.length !== selectedIds.length || selected.some(m => m.accountingSlug)) {
    throw new Error("Choose workload groups in the exercise form. Detailed anatomical emphasis belongs in the Exercise Coach profile.");
  }
  const movement = await prisma.movementGroup.findUnique({ where: { id: movementGroupId }, select: { name: true } });
  if (!movement) throw new Error("Movement group not found.");
  const regionName = chestRegionForMovement[movement.name];
  const matches = regionName ? await prisma.muscle.findMany({
    where: { slug: { in: ["chest", "upper-chest", "mid-chest", "lower-chest"] } },
    select: { id: true, name: true, slug: true },
  }) : [];
  const chestId = matches.find((row) => row.slug === "chest")?.id;
  const primary = classifyChestPrimary({ movementName: movement.name, primaryIds: primaryMuscleIds,
    chestId,
    regionId: matches.find((row) => row.name === regionName)?.id,
    chestRegionIds: matches.filter((row) => row.slug !== "chest").map((row) => row.id) });
  if (primary.length === 0) throw new Error("At least one primary muscle is required.");
  return { primary, secondary: secondaryMuscleIds.filter((id) => !primary.includes(id) && (!regionName || id !== chestId)) };
}

function userCatalogKey(userId: string, name: string) {
  return `user:${userId}:${slugify(name)}:${Date.now().toString(36)}`;
}

async function replaceMuscleLinks(
  exerciseId: string,
  primaryMuscleIds: string[],
  secondaryMuscleIds: string[],
  tx: Prisma.TransactionClient,
  reassessExisting = false,
) {
  await tx.exercisePrimaryMuscle.deleteMany({ where: { exerciseId } });
  await tx.exerciseSecondaryMuscle.deleteMany({ where: { exerciseId, muscleId: { notIn: secondaryMuscleIds } } });

  if (primaryMuscleIds.length > 0) {
    await tx.exercisePrimaryMuscle.createMany({
      data: primaryMuscleIds.map((muscleId) => ({ exerciseId, muscleId })),
      skipDuplicates: true,
    });
  }

  if (secondaryMuscleIds.length > 0) {
    await tx.exerciseSecondaryMuscle.createMany({
      data: secondaryMuscleIds.map((muscleId) => ({ exerciseId, muscleId })),
      skipDuplicates: true,
    });
    if (reassessExisting) {
      await tx.exerciseSecondaryMuscle.updateMany({ where: { exerciseId, muscleId: { in: secondaryMuscleIds } }, data: {
        contributionEstimate: null, assessmentRationale: null, assessedAt: null, assessmentModel: null, assessmentVersion: { increment: 1 },
      } });
    }
  }
}


export async function createExercise(formData: FormData) {
  const userId = await requireUserId();
  const { input, tags, primaryMuscleIds, secondaryMuscleIds } = parseExerciseForm(formData);
  const muscles = await resolveChestMuscles(input.movementGroupId, primaryMuscleIds, secondaryMuscleIds);

  await prisma.$transaction(async (tx) => {
    const created = await tx.exercise.create({
      data: {
        userId,
        name: input.name,
        slug: slugify(input.name),
        catalogKey: userCatalogKey(userId, input.name),
        movementGroupId: input.movementGroupId,
        defaultMinReps: null,
        defaultMaxReps: null,
        tags,
        setupNotes: input.setupNotes || null,
        minimumWeightIncrement: input.minimumWeightIncrement,
        isSeed: false,
        isActive: input.isActive,
        isArchived: input.isArchived,
      },
    });

    await replaceMuscleLinks(created.id, muscles.primary, muscles.secondary, tx);
    return created;
  });

  revalidatePath("/exercises");
  redirect("/exercises");
}

export async function saveExercise(exerciseId: string, formData: FormData) {
  const userId = await requireUserId();
  const existing = await prisma.exercise.findFirst({
    where: { id: exerciseId, ...exerciseAccessWhere(userId) },
    include: { primaryMuscles: true, secondaryMuscles: true },
  });

  if (!existing) redirect("/exercises");

  const { input, tags, primaryMuscleIds, secondaryMuscleIds } = parseExerciseForm(formData);
  const muscles = await resolveChestMuscles(input.movementGroupId, primaryMuscleIds, secondaryMuscleIds);

  const saved = await prisma.$transaction(async (tx) => {
    if (existing.userId === null) {
      const copy = await tx.exercise.create({
        data: {
          userId,
          name: input.name,
          slug: slugify(input.name),
          catalogKey: userCatalogKey(userId, input.name),
          movementGroupId: input.movementGroupId,
          defaultMinReps: null,
          defaultMaxReps: null,
          tags,
          setupNotes: input.setupNotes || null,
          minimumWeightIncrement: input.minimumWeightIncrement,
          isSeed: false,
          isActive: input.isActive,
          isArchived: input.isArchived,
        },
      });
      await replaceMuscleLinks(copy.id, muscles.primary, muscles.secondary, tx);
      const coachingProfile = await tx.exerciseCoachingProfile.findUnique({
        where: { userId_exerciseId: { userId, exerciseId: existing.id } },
      });
      if (coachingProfile) {
        await tx.exerciseCoachingProfile.create({ data: {
          userId, exerciseId: copy.id,
          preference: coachingProfile.preference,
          intensifierPreference: coachingProfile.intensifierPreference,
          allowedIntensifierIds: coachingProfile.allowedIntensifierIds,
          notes: coachingProfile.notes,
          executionSetup: coachingProfile.executionSetup,
          lastConfirmedAt: coachingProfile.lastConfirmedAt,
        } });
      }
      return copy;
    }

    const updated = await tx.exercise.update({
      where: { id: existing.id },
      data: {
        name: input.name,
        slug: slugify(input.name),
        movementGroupId: input.movementGroupId,
        defaultMinReps: null,
        defaultMaxReps: null,
        tags,
        setupNotes: input.setupNotes || null,
        minimumWeightIncrement: input.minimumWeightIncrement,
        isActive: input.isActive,
        isArchived: input.isArchived,
      },
    });
    await replaceMuscleLinks(updated.id, muscles.primary, muscles.secondary, tx,
      existing.name !== input.name || existing.movementGroupId !== input.movementGroupId ||
      (existing.setupNotes ?? "") !== (input.setupNotes ?? "") ||
      existing.primaryMuscles.map((link) => link.muscleId).sort().join(",") !== [...muscles.primary].sort().join(","));
    return updated;
  });

  revalidatePath("/exercises");
  revalidatePath(`/exercises/${exerciseId}`);
  redirect(`/exercises/${saved.id}`);
}

async function setExerciseArchived(formData: FormData, archived: boolean) {
  const userId = await requireUserId();
  const exerciseId = String(formData.get("exerciseId") ?? "");
  const exercise = await prisma.exercise.findFirst({ where: { id: exerciseId, ...exerciseAccessWhere(userId) } });
  if (!exercise) redirect("/exercises");
  if (exercise.userId === null) {
    await prisma.exerciseCoachingProfile.upsert({ where: { userId_exerciseId: { userId, exerciseId } },
      create: { userId, exerciseId, isArchived: archived }, update: { isArchived: archived } });
  } else {
    await prisma.exercise.update({ where: { id: exercise.id }, data: { isArchived: archived, isActive: !archived } });
  }
  for (const path of ["/exercises", `/exercises/${exerciseId}`, "/templates", "/programs", "/plan", "/plan/week", "/log", "/ai-analysis"]) revalidatePath(path, "layout");
}

export async function archiveExercise(formData: FormData) { await setExerciseArchived(formData, true); }
export async function restoreExercise(formData: FormData) { await setExerciseArchived(formData, false); }
