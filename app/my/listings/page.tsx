import type { Metadata } from "next";
import { SignedInPage } from "@/components/SignedInPage";
import { MyListings } from "@/components/views/MyListings";

export const metadata: Metadata = { title: "My listings · LendLoop" };

export default function Page() {
  return <SignedInPage><MyListings /></SignedInPage>;
}
