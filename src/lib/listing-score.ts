/** Pure: picks the leading listing for listing_report. Loaded by tools/rules.test.mjs. */

/**
 * Which listing is doing best, and how sure that is. Judged on A-tier
 * applicants (cost per A-tier where both have spend), then qualified, never
 * raw volume. Below five applicants on the leader, it says it's too early.
 */
export function bestListing(rows: { listingId: string; board: string; variant: string; applicants: number; qualified: number; tiers: { A: number }; costPerATier: number | null }[]) {
  const scored = rows.filter((r) => r.applicants > 0);
  if (scored.length < 2) return null;
  const allPaid = scored.every((r) => r.costPerATier !== null);
  const sorted = [...scored].sort((a, b) =>
    allPaid ? a.costPerATier! - b.costPerATier! : b.tiers.A - a.tiers.A || b.qualified / b.applicants - a.qualified / a.applicants,
  );
  const top = sorted[0];
  if (!top.tiers.A && !top.qualified) return null;
  const by = allPaid ? "cost per A-tier applicant" : top.tiers.A ? "A-tier applicants" : "share who met the must-haves";
  return {
    listingId: top.listingId,
    label: `${top.board} ${top.variant}`,
    by,
    confident: top.applicants >= 5 && sorted[1].applicants >= 5,
    note: top.applicants >= 5 && sorted[1].applicants >= 5 ? "" : "Fewer than five applicants on one side; treat this as a lean, not a result.",
  };
}

type TestRow = {
  listingId: string;
  board: string;
  variant: string;
  status: string;
  applicants: number;
  qualified: number;
  tiers: { A: number };
  costPerATier: number | null;
};

/** The letter create_listing gives a new variant on a board: the first one not taken. */
function nextVariant(used: string[]): string | null {
  const taken = new Set(used.map((v) => v.toUpperCase()));
  return "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").find((l) => !taken.has(l)) ?? null;
}

export type ListingTest = {
  /** write_variant: a new listing on `board`, copied from `from`, changing one thing. pause: stop paying for `from`. wait: too early to change anything. */
  action: "write_variant" | "pause" | "wait";
  board: string;
  /** The listing to copy (write_variant) or pause (pause). */
  from: { listingId: string; label: string } | null;
  /** The letter create_listing will give the new variant. */
  variant: string | null;
  why: string;
};

/**
 * What to test next on a job's listings, judged the way bestListing judges:
 * on A-tier applicants and their cost, never raw volume. One suggestion, in
 * this order: wait while the lead rests on small numbers, pause a clear loser
 * on the leader's board, write the next variant against a confident leader,
 * or give a lone listing with traffic a challenger. It never writes the copy; the
 * assistant does, from the listing it names, and changes one thing.
 * Null when there's nothing worth saying.
 */
export function nextListingTest(rows: TestRow[], best: ReturnType<typeof bestListing>): ListingTest | null {
  const label = (r: TestRow) => `${r.board} ${r.variant}`;
  const open = rows.filter((r) => r.status === "LIVE" || r.status === "PAUSED");
  const variantsOn = (board: string) => rows.filter((r) => r.board === board).map((r) => r.variant);

  if (!best) {
    // One listing on a board, with enough traffic to be worth a challenger.
    const lone = open.find((r) => r.applicants >= 5 && variantsOn(r.board).length === 1);
    if (!lone) return null;
    const v = nextVariant(variantsOn(lone.board));
    if (!v) return null;
    return { action: "write_variant", board: lone.board, from: { listingId: lone.listingId, label: label(lone) }, variant: v, why: `${label(lone)} is the only listing on ${lone.board} and has ${lone.applicants} applicants. Test variant ${v} against it, changing one thing.` };
  }

  const leader = rows.find((r) => r.listingId === best.listingId)!;
  if (!best.confident) return { action: "wait", board: leader.board, from: { listingId: leader.listingId, label: best.label }, variant: null, why: `${best.label} leads on ${best.by}, but on fewer than five applicants a side. Let them run before changing anything.` };

  // A clear loser still live on the leader's board: twice the cost per A-tier, or ten applicants and no A.
  const loser = open.find(
    (r) =>
      r.board === leader.board &&
      r.listingId !== leader.listingId &&
      r.status === "LIVE" &&
      r.applicants >= 5 &&
      ((r.costPerATier !== null && leader.costPerATier !== null && r.costPerATier >= leader.costPerATier * 2) || (r.applicants >= 10 && r.tiers.A === 0)),
  );
  if (loser)
    return {
      action: "pause",
      board: loser.board,
      from: { listingId: loser.listingId, label: label(loser) },
      variant: null,
      why: loser.tiers.A === 0 ? `${label(loser)} has ${loser.applicants} applicants and no A-tier; ${best.label} leads. Pause it and put its spend behind the leader.` : `${label(loser)} costs ${Math.round((loser.costPerATier! / leader.costPerATier!) * 10) / 10}× as much per A-tier applicant as ${best.label}. Pause it.`,
    };

  const v = nextVariant(variantsOn(leader.board));
  if (!v) return null;
  return { action: "write_variant", board: leader.board, from: { listingId: leader.listingId, label: best.label }, variant: v, why: `${best.label} leads on ${best.by}. Test variant ${v} against it: copy it and change one thing (the title, the pay line, the opening or the must-haves).` };
}
