import { Stack, router, usePathname } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { ActivityIndicator, AppState, Platform, StyleSheet, Text, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { MessageNotice, Toast } from "../components/Overlays";
import { tick } from "../lib/clock";
import { isBusy, useStore } from "../lib/store";
import { colors } from "../lib/theme";

export default function RootLayout() {
  const ready = useStore((s) => s.ready);
  const profileId = useStore((s) => s.profileId);
  const account = useStore((s) => s.account);
  const path = usePathname();

  useEffect(() => {
    void useStore.getState().init();
  }, []);

  // Horloge : 2 fois par seconde (apparition progressive des commentaires et messages).
  useEffect(() => {
    const id = setInterval(tick, 500);
    return () => clearInterval(id);
  }, []);

  // Synchronisation avec le serveur : rapide quand une génération est en cours, lente sinon.
  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const loop = async () => {
      if (stop) return;
      const s = useStore.getState();
      if (s.profileId && AppState.currentState === "active") await s.refresh();
      timer = setTimeout(loop, isBusy(useStore.getState().data) ? 1500 : 5000);
    };
    timer = setTimeout(loop, 1500);
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, []);

  // Sans compte : écran de connexion. Sans persona choisie : écran de choix de persona.
  useEffect(() => {
    if (!ready) return;
    if (!account) {
      if (path !== "/login") router.replace("/login");
    } else if (!account.email) {
      // Ancien compte à mot de passe : il doit d'abord rattacher un e-mail.
      if (path !== "/link-email") router.replace("/link-email");
    } else if (!profileId && path !== "/profiles") router.replace("/profiles");
  }, [ready, account, profileId, path]);

  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <View style={styles.outer}>
        <View style={styles.phone}>
          {ready ? (
            <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg }, animation: "slide_from_right" }}>
              <Stack.Screen name="compose" options={{ presentation: "modal", animation: "slide_from_bottom" }} />
            </Stack>
          ) : (
            <View style={styles.loading}>
              <Text style={{ fontSize: 48 }}>🦉</Text>
              <ActivityIndicator color={colors.accent} />
            </View>
          )}
          {ready && profileId && <MessageNotice />}
          <Toast />
        </View>
      </View>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  // Sur grand écran (web), l'app garde une largeur de téléphone, centrée.
  outer: { flex: 1, backgroundColor: Platform.OS === "web" ? "#070604" : colors.bg, alignItems: "center" },
  phone: {
    flex: 1,
    width: "100%",
    maxWidth: Platform.OS === "web" ? 520 : undefined,
    backgroundColor: colors.bg,
    borderLeftWidth: Platform.OS === "web" ? 1 : 0,
    borderRightWidth: Platform.OS === "web" ? 1 : 0,
    borderColor: colors.line,
    overflow: "hidden",
  },
  loading: { flex: 1, alignItems: "center", justifyContent: "center", gap: 16 },
});
