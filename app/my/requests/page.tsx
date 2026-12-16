import type { Metadata } from "next";
import { SignedInPage } from "@/components/SignedInPage";
import { MyRequests } from "@/components/views/MyRequests";

export const metadata: Metadata = { title: "My requests · LendLoop" };

export default function Page() {
  return <SignedInPage><MyRequests /></SignedInPage>;
}
