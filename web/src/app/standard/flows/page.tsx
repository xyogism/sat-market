/**
 * /standard/flows: the NECTA Map (Network Energy Currents of Transactional
 * Attention) as a watch-only demo: paste an address, see its balance over time
 * and its transactions. Rendered by the layout (StandardSwitch ->
 * components/necta/NectaDemo.tsx); this page only names it.
 */
import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";

export const metadata: Metadata = pageMeta({
  title: "NECTA Map: look up a bitcoin address",
  description:
    "Paste any bitcoin address to see its balance over time and every transaction, watch-only. Your browser asks mempool.space directly; nothing is sent to or stored by Sat Market.",
  path: "/standard/flows",
});

export default function StandardFlowsPage() {
  return null;
}
