import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "org.lume.workspace",
  appName: "Lume Workspace",
  webDir: "dist",
  server: { androidScheme: "https", cleartext: false },
  plugins: {
    SplashScreen: { launchAutoHide: true, backgroundColor: "#F3F3EF" },
  },
};

export default config;
