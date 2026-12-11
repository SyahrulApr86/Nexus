import { serveOpenIdConfiguration, servePreflight } from "@/lib/oauth/discovery";

/** OpenID Provider configuration (src/lib/oauth/discovery.ts). */
export const GET = serveOpenIdConfiguration;
export const OPTIONS = servePreflight;
