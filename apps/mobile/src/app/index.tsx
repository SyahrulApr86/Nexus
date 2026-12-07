import { Redirect } from "expo-router";
import { useAuth } from "@/auth/auth";

/** The app's entry (and nexus:// with no path): the notes when signed in, sign-in otherwise. */
export default function Index() {
  const { user } = useAuth();
  return <Redirect href={user ? "/notes" : "/sign-in"} />;
}
