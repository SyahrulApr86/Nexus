import { servePreflight, serveProtectedResourceMetadata } from "@/lib/oauth/discovery";

/** RFC 9728 protected resource metadata for /api/mcp (src/lib/oauth/discovery.ts). */
export const GET = serveProtectedResourceMetadata;
export const OPTIONS = servePreflight;
