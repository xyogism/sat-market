"use client";

/**
 * Renders the Bitcoin Standard calculator view for the current URL, inside
 * the layout (app/standard/layout.tsx). The pages themselves render nothing
 * but their metadata: keeping the views here means one form and one results
 * column exist at a time (Next keeps visited pages mounted but hidden, which
 * would duplicate every input id), and moving between History and
 * Projections doesn't even remount the form.
 */
import { usePathname } from "next/navigation";
import { StandardAnalysis } from "./StandardAnalysis";
import { StandardCalculator } from "./StandardCalculator";

export function StandardViews() {
  const path = usePathname();
  if (path === "/standard/analysis") {
    return (
      <div className="flex flex-col gap-4">
        <p className="max-w-3xl text-sm text-muted">
          The margin between deep debt and a fortune can be a few points of saving rate. See where it is for your income, how much the switch date matters, and what it would
          take to reach a goal.
        </p>
        <StandardAnalysis />
      </div>
    );
  }
  return <StandardCalculator view={path === "/standard/projections" ? "projections" : "history"} />;
}

/**
 * The calculator views need BTC's price history (from the database); the NECTA
 * Map demo doesn't (the browser asks mempool.space itself), so it renders even
 * when the database is down.
 */
export function StandardSwitch({ calculator, necta }: { calculator: React.ReactNode; necta: React.ReactNode }) {
  const path = usePathname();
  return <>{path === "/standard/flows" ? necta : calculator}</>;
}
