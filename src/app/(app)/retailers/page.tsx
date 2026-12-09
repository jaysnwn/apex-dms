import type { Metadata } from "next";
import { RetailerList, type RetailerListParams } from "./retailer-list";

export const metadata: Metadata = { title: "Retailers" };

export default async function RetailersPage({ searchParams }: { searchParams: Promise<RetailerListParams> }) {
  return <RetailerList personal={false} sp={await searchParams} />;
}
