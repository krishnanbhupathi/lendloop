import type { Metadata } from "next";
import { SignedInPage } from "@/components/SignedInPage";
import { IncomingRequests } from "@/components/views/IncomingRequests";

export const metadata: Metadata = { title: "Incoming requests · LendLoop" };

export default function Page() {
  return <SignedInPage><IncomingRequests /></SignedInPage>;
}
