import { Stack, ThemeProvider as NavigationThemeProvider } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { LogBox, StyleSheet } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { AuthProvider, useAuth } from "@/auth/auth";
import { DataProvider } from "@/data/provider";
import { useLiveSync } from "@/live/use-live-sync";
import { NoticeToast } from "@/components/notice-toast";
import { RecentTracker } from "@/components/recent-tracker";
import { SheetLayout, sheetNeedsInset } from "@/components/sheet-layout";
import { useAppFonts } from "@/theme/fonts";
import { headerOptions, navigationTheme } from "@/theme/navigation";
import { ThemeProvider, useTheme } from "@/theme/theme";

// Expo's DOM component wrapper sends props and native-action results to the editor WebView with
// injectJavaScript and does not catch the rejection when the WebView cannot be found: just removed
// (leaving a note), or, on Android, not yet registered when the wrapper first sends its props on
// mount. Nothing is lost: the props go again once the page is ready, and the note session saved on
// the native side already. iOS and Android word the error differently.
LogBox.ignoreLogs(["Unable to find the 'DomWebView' view with tag", "Call to function 'DomWebView.injectJavaScript' has been rejected"]);

void SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const fontsReady = useAppFonts();
  if (!fontsReady) return null;
  return (
    <GestureHandlerRootView style={styles.root}>
      <KeyboardProvider statusBarTranslucent navigationBarTranslucent>
        <ThemeProvider>
          <AuthProvider>
            <DataProvider>
              <RootStack />
            </DataProvider>
          </AuthProvider>
        </ThemeProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}

function LiveSync() {
  useLiveSync();
  return null;
}

function RootStack() {
  const { colors, scheme } = useTheme();
  const { user, pending } = useAuth();

  useEffect(() => {
    if (!pending) void SplashScreen.hideAsync();
  }, [pending]);
  if (pending) return null;

  const sheet = {
    presentation: "formSheet" as const,
    sheetGrabberVisible: true,
    sheetAllowedDetents: [0.6, 1],
    sheetCornerRadius: 16,
    contentStyle: { backgroundColor: colors.raised },
    headerStyle: { backgroundColor: colors.raised },
  };

  return (
    <NavigationThemeProvider value={navigationTheme(colors, scheme)}>
      <StatusBar style={scheme === "dark" ? "light" : "dark"} />
      {user ? <LiveSync /> : null}
      <RecentTracker />
      <Stack
        screenOptions={headerOptions(colors)}
        screenLayout={({ options, children }) =>
          sheetNeedsInset && options.presentation === "formSheet" && options.headerShown !== false ? <SheetLayout>{children}</SheetLayout> : children
        }
      >
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Protected guard={!user}>
          <Stack.Screen name="sign-in" options={{ headerShown: false }} />
        </Stack.Protected>
        <Stack.Screen name="server" options={{ ...sheet, title: "Server" }} />
        <Stack.Protected guard={!!user}>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="note/[id]" options={{ title: "" }} />
          <Stack.Screen name="backlinks/[id]" options={{ ...sheet, title: "Backlinks" }} />
          <Stack.Screen name="outgoing/[id]" options={{ ...sheet, title: "Outgoing links" }} />
          <Stack.Screen name="outline/[id]" options={{ ...sheet, title: "Outline" }} />
          <Stack.Screen name="properties/[id]" options={{ ...sheet, title: "Properties" }} />
          <Stack.Screen name="conflict/[id]" options={{ ...sheet, sheetAllowedDetents: [1], title: "Compare versions" }} />
          <Stack.Screen name="vaults" options={{ ...sheet, title: "Vaults" }} />
          <Stack.Screen name="name" options={{ ...sheet, sheetAllowedDetents: "fitToContents", title: "" }} />
          <Stack.Screen name="move" options={{ ...sheet, title: "Move to" }} />
          <Stack.Screen name="history/[id]" options={{ ...sheet, sheetAllowedDetents: [1], title: "Version history" }} />
          <Stack.Screen name="share/[id]" options={{ ...sheet, title: "Share" }} />
          <Stack.Screen name="templates" options={{ ...sheet, title: "Templates" }} />
          <Stack.Screen name="attachments" options={{ ...sheet, sheetAllowedDetents: [0.75, 1], title: "Attachments" }} />
          <Stack.Screen name="attachment" options={{ title: "" }} />
          <Stack.Screen name="dev-checks" options={{ title: "Core self-check" }} />
          {/* app-screens track */}
          <Stack.Screen name="calendar" options={{ ...sheet, title: "Calendar" }} />
          <Stack.Screen name="switcher" options={{ ...sheet, sheetAllowedDetents: [1], headerShown: false }} />
          <Stack.Screen name="graph" options={{ title: "Graph" }} />
          <Stack.Screen name="canvas/[id]" options={{ title: "" }} />
          <Stack.Screen name="assistant" options={{ title: "Assistant" }} />
          <Stack.Screen name="assistant-history" options={{ ...sheet, title: "Chats" }} />
          <Stack.Screen name="graph-settings" options={{ ...sheet, sheetAllowedDetents: [0.6, 1], title: "Graph settings" }} />
        </Stack.Protected>
      </Stack>
      <NoticeToast />
    </NavigationThemeProvider>
  );
}

const styles = StyleSheet.create({ root: { flex: 1 } });
