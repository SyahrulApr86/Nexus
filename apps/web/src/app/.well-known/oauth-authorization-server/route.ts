import { serveAuthServerMetadata, servePreflight } from "@/lib/oauth/discovery";

/** RFC 8414 authorization server metadata (src/lib/oauth/discovery.ts). */
export const GET = serveAuthServerMetadata;
export const OPTIONS = servePreflight;
