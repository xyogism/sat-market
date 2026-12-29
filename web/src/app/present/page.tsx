/**
 * /present: lecture mode. A full-screen slide deck (arrow keys, swipe or
 * buttons) that tells the sats story with live numbers from the database:
 * what a sat is, everyday prices in dollars vs sats, stocks in sats, what moves
 * with bitcoin, the calculator's $1,000-a-month example, a "try it" slide with
 * a QR code, and an honest risks slide. U.S. averages (no location), rendered
 * on the server per request, with the "since" month from ?from=YYYY-MM (picker in the top bar); each slide shows a placeholder if its data is
 * missing, never invented numbers.
 */
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { Deck } from "@/components/present/Deck";
import { buildSlides } from "@/components/present/Slides";
import { requestFrom, type SearchParams } from "@/lib/locationServer";
import { loadPresentData } from "@/lib/presentData";
import { fromBounds } from "@/lib/startDate";

export const metadata: Metadata = {
  title: "Lecture mode: living on a bitcoin standard",
  description: "A slide-by-slide walkthrough of sats, everyday prices, stocks in sats and the Bitcoin Standard calculator, with live numbers.",
};

export default function PresentPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    // Static shell while the numbers load: a full-screen dark panel, same as the deck's background (no layout jump).
    <Suspense fallback={<div className="fixed inset-0 z-50 bg-bg" aria-busy="true" />}>
      <PresentDeck searchParams={searchParams} />
    </Suspense>
  );
}

async function PresentDeck({ searchParams }: { searchParams: SearchParams }) {
  await connection(); // per request, not at build time
  // ?from=YYYY-MM (else the cookie, else July 2015): every slide's numbers and text start there, rendered on the server.
  const from = await requestFrom(searchParams);
  const data = await loadPresentData(from);
  return <Deck slides={buildSlides(data)} from={from} bounds={fromBounds(new Date())} />;
}
