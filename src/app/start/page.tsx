import { requireSeat } from "@/lib/auth";
import { redirect } from "next/navigation";
import { seesEverything } from "@/lib/team";
import { STARTERS } from "@/lib/starters";
import { BOARDS } from "@/lib/boards";
import { Lockup } from "@/components/brand";
import { StartWizard } from "@/components/start-wizard";

export const metadata = { title: "Post a role" };
export const dynamic = "force-dynamic";

/**
 * The setup wizard: a role live on its own apply link in about two minutes,
 * without Claude. A fresh instance's owner lands here straight after /setup;
 * anyone who can open roles can come back from Jobs.
 */
export default async function StartPage() {
  const { workspace, seat } = await requireSeat();
  if (!seesEverything(seat.role)) redirect("/jobs");
  const starters = STARTERS.map((s) => ({ key: s.key, name: s.name, blurb: s.blurb, title: s.title, employmentType: s.employmentType, workplace: s.workplace, boards: s.boards }));
  const boards = BOARDS.filter((b) => b.key !== "careers" && b.key !== "generic").map((b) => ({ key: b.key, name: b.name, audience: b.audience }));
  return (
    <main className="min-h-screen px-4 py-8 sm:py-14 relative overflow-hidden">
      <div className="aurora" aria-hidden="true">
        <i />
        <i />
      </div>
      <div className="relative mx-auto w-full max-w-xl space-y-8">
        <Lockup size={18} />
        <StartWizard starters={starters} boards={boards} company={workspace.companyName} />
      </div>
    </main>
  );
}
