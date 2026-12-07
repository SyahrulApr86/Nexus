import { Alert, Platform } from "react-native";

/** A native confirmation dialog; resolves true when the user picks the confirming button. */
export function confirm(opts: { title: string; body?: string; confirm: string; danger?: boolean }): Promise<boolean> {
  if (Platform.OS === "web") return Promise.resolve(globalThis.confirm?.(`${opts.title}\n\n${opts.body ?? ""}`) ?? false);
  return new Promise((resolve) =>
    Alert.alert(opts.title, opts.body, [
      { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
      { text: opts.confirm, style: opts.danger ? "destructive" : "default", onPress: () => resolve(true) },
    ], { cancelable: true, onDismiss: () => resolve(false) }),
  );
}

export function notify(title: string, body?: string) {
  if (Platform.OS === "web") globalThis.alert?.(body ? `${title}\n\n${body}` : title);
  else Alert.alert(title, body);
}
