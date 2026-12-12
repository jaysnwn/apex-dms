import type { Metadata } from "next";
import { RetailerList, type RetailerListParams } from "./retailer-list";
import { getBusinessSettings } from "@/lib/business";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getBusinessSettings()).terms.many };
}

export default async function RetailersPage({ searchParams }: { searchParams: Promise<RetailerListParams> }) {
  return <RetailerList personal={false} sp={await searchParams} />;
}
