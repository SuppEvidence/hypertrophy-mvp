import { muscleCatalog } from "./catalog";

// Keep the full anatomy catalog for saved references and historical accounting.
const nonTargetGroups = new Set([
  "jaw", "facial-muscles", "pelvic-floor", "respiratory-muscles",
  "intrinsic-hand-muscles", "intrinsic-foot-muscles", "toe-flexors", "toe-extensors",
]);
const nonTargetDetails = new Set(["suprahyoids", "infrahyoids"]);
export const nonBodybuildingTargetSlugs = muscleCatalog
  .filter(({ slug, accountingSlug }) => nonTargetGroups.has(slug) ||
    nonTargetDetails.has(slug) || (accountingSlug !== null && nonTargetGroups.has(accountingSlug)))
  .map(({ slug }) => slug);
const excluded = new Set(nonBodybuildingTargetSlugs);

export const isBodybuildingTarget = (muscle: { slug: string }) => !excluded.has(muscle.slug);
export const bodybuildingTargetWhere = { slug: { notIn: nonBodybuildingTargetSlugs } };
export const bodybuildingWorkloadWhere = {
  accountingSlug: null,
  slug: { not: "chest", notIn: nonBodybuildingTargetSlugs },
};
