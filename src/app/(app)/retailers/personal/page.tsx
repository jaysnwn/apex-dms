import type { Metadata } from "next";
import { RetailerList, type RetailerListParams } from "../retailer-list";

export const metadata: Metadata = { title: "Personal customers" };

export default async function PersonalCustomersPage({ searchParams }: { searchParams: Promise<RetailerListParams> }) {
  return <RetailerList personal sp={await searchParams} />;
}
