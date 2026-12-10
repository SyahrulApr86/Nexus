import type { ExpoConfig } from "expo/config";

const FRAME = "#02070a";
const fonts = [
  "./assets/fonts/HankenGrotesk-Regular.ttf",
  "./assets/fonts/HankenGrotesk-Medium.ttf",
  "./assets/fonts/HankenGrotesk-SemiBold.ttf",
  "./assets/fonts/Literata-Regular.ttf",
  "./assets/fonts/Literata-Italic.ttf",
  "./assets/fonts/Literata-SemiBold.ttf",
  "./assets/fonts/JetBrainsMono-Regular.ttf",
];

/**
 * Native app config. Bundle ids are fixed; EAS project id and owner are filled in by
 * `eas init` on the account that publishes (see README, Release).
 */
const config: ExpoConfig = {
  name: "Nexus",
  slug: "nexus",
  version: "0.1.0",
  orientation: "default",
  icon: "./assets/images/icon.png",
  scheme: "nexus",
  userInterfaceStyle: "automatic",
  backgroundColor: FRAME,
  ios: {
    bundleIdentifier: "com.syahrulapriansyah.nexus",
    supportsTablet: true,
    config: { usesNonExemptEncryption: false },
  },
  android: {
    package: "com.syahrulapriansyah.nexus",
    adaptiveIcon: {
      backgroundColor: FRAME,
      foregroundImage: "./assets/images/android-icon-foreground.png",
      monochromeImage: "./assets/images/android-icon-monochrome.png",
    },
    // Off: with Android's OnBackInvokedCallback on, the back button never reaches React Native's
    // BackHandler (so navigation never sees it) and every Back closed the app, sheets included.
    predictiveBackGestureEnabled: false,
    softwareKeyboardLayoutMode: "resize",
    // Notes and sessions live on the server; nothing on the phone should land in a cloud backup.
    allowBackup: false,
  },
  web: { output: "single", favicon: "./assets/images/favicon.png" },
  plugins: [
    "expo-router",
    "expo-secure-store",
    "expo-sqlite",
    [
      "expo-image-picker",
      {
        photosPermission: "Nexus adds the photos you pick to your notes.",
        cameraPermission: "Nexus uses the camera to take photos for your notes.",
        microphonePermission: false,
      },
    ],
    "expo-document-picker",
    ["expo-font", { fonts }],
    ["expo-splash-screen", { backgroundColor: FRAME, image: "./assets/images/splash-icon.png", imageWidth: 160 }],
  ],
  experiments: { typedRoutes: true, reactCompiler: true },
};

export default config;
