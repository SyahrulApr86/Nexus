import { oauthProviderClient } from "@better-auth/oauth-provider/client";
import { createAuthClient } from "better-auth/react";

/**
 * oauthProviderClient: on the sign-in page reached from an OAuth authorization (an MCP client
 * connecting, src/lib/auth.ts), it sends the page's signed query with the credentials so Better Auth
 * continues to the consent page. On any page without a signed query it adds nothing.
 */
export const authClient = createAuthClient({ plugins: [oauthProviderClient()] });
export const { signIn, signUp, signOut, useSession } = authClient;
