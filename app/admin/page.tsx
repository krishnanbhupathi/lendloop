import type { Metadata } from "next";
import { SignedInPage } from "@/components/SignedInPage";
import { AdminDashboard } from "@/components/views/AdminDashboard";

export const metadata: Metadata = { title: "Admin · LendLoop" };

export default function Page() {
  return <SignedInPage adminOnly><AdminDashboard /></SignedInPage>;
}
