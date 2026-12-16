import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";

const isSignedInRoute = createRouteMatcher(["/tools(.*)", "/my(.*)", "/admin(.*)"]);

// Sends signed-out visitors of app pages to sign-in instead of an empty page.
// This is a UX convenience only: authorization is enforced inside Convex.
export default clerkMiddleware(async (auth, req) => {
  if (isSignedInRoute(req)) await auth.protect();
});

export const config = {
  matcher: [
    // Skip Next.js internals and static files, unless found in search params.
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    // Always run for API routes.
    "/(api|trpc)(.*)",
  ],
};
