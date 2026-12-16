import type { Metadata } from "next";
import { SignedInPage } from "@/components/SignedInPage";
import { BrowseTools } from "@/components/views/BrowseTools";

export const metadata: Metadata = { title: "Browse tools · LendLoop" };

export default function Page() {
  return <SignedInPage><BrowseTools /></SignedInPage>;
}
