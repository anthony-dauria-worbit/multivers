import { router } from "expo-router";
import { useEffect, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FadeIn } from "../components/motion";
import { Button, styles as ui } from "../components/ui";
import { api } from "../lib/api";
import { haptic } from "../lib/haptics";
import { useStore } from "../lib/store";
import { colors } from "../lib/theme";

// Connexion / création de compte. Un compte regroupe plusieurs personas (comme sur Character.AI).
export default function Login() {
  const insets = useSafeAreaInsets();
  const authenticate = useStore((s) => s.authenticate);
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [inviteRequired, setInviteRequired] = useState(false);
  useEffect(() => {
    api.authConfig().then((c) => setInviteRequired(c.inviteRequired)).catch(() => {});
  }, []);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setError(null);
    if (mode === "signup" && password !== confirm) return setError("Les deux mots de passe ne correspondent pas.");
    setBusy(true);
    const err = await authenticate(mode, { username: username.trim(), password, displayName: displayName.trim() || undefined, inviteCode: inviteCode.trim() || undefined });
    setBusy(false);
    if (err) {
      haptic.medium();
      setError(err);
    } else {
      haptic.success();
      router.replace("/profiles");
    }
  };

  const field = (props: React.ComponentProps<typeof TextInput> & { label: string }) => (
    <View style={{ gap: 6 }}>
      <Text style={ui.fieldLabel}>{props.label}</Text>
      <TextInput placeholderTextColor={colors.muted} autoCapitalize="none" autoCorrect={false} {...props} style={[ui.input, s.input]} />
    </View>
  );

  return (
    <KeyboardAvoidingView style={ui.screen} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView contentContainerStyle={[s.wrap, { paddingTop: insets.top + 48 }]} keyboardShouldPersistTaps="handled">
        <FadeIn from="top">
          <Text style={s.logo}>✨</Text>
        </FadeIn>
        <FadeIn delay={60}>
          <Text style={s.title}>Multivers</Text>
          <Text style={s.subtitle}>Les réseaux sociaux de tes univers préférés</Text>
        </FadeIn>

        <FadeIn delay={120} style={s.card}>
          <View style={s.tabs}>
            {(["login", "signup"] as const).map((m) => (
              <Pressable
                key={m}
                onPress={() => {
                  haptic.tap();
                  setMode(m);
                  setError(null);
                }}
                style={[s.tab, mode === m && s.tabOn]}
              >
                <Text style={[s.tabText, mode === m && { color: colors.onAccent }]}>{m === "login" ? "Connexion" : "Créer un compte"}</Text>
              </Pressable>
            ))}
          </View>

          {field({ label: "Identifiant", value: username, onChangeText: setUsername, placeholder: "ex. anthony", textContentType: "username", autoComplete: "username" })}
          {mode === "signup" && field({ label: "Nom affiché (facultatif)", value: displayName, onChangeText: setDisplayName, placeholder: "ex. Anthony", autoCapitalize: "words" })}
          {field({
            label: "Mot de passe",
            value: password,
            onChangeText: setPassword,
            secureTextEntry: true,
            placeholder: mode === "signup" ? "8 caractères minimum" : "",
            textContentType: mode === "signup" ? "newPassword" : "password",
            autoComplete: mode === "signup" ? "new-password" : "current-password",
            onSubmitEditing: mode === "login" ? submit : undefined,
          })}
          {mode === "signup" &&
            field({ label: "Confirmer le mot de passe", value: confirm, onChangeText: setConfirm, secureTextEntry: true, textContentType: "newPassword", autoComplete: "new-password", onSubmitEditing: submit })}
          {mode === "signup" && inviteRequired && field({ label: "Code d’invitation", value: inviteCode, onChangeText: setInviteCode, placeholder: "Demande-le à l’administrateur" })}

          {error && (
            <FadeIn from="scale">
              <Text style={s.error}>⚠ {error}</Text>
            </FadeIn>
          )}
          <Button label={busy ? "…" : mode === "login" ? "Se connecter" : "Créer mon compte"} disabled={busy || !username.trim() || !password} onPress={submit} />
          <Text style={[ui.muted, { textAlign: "center", fontSize: 12.5 }]}>
            {mode === "signup"
              ? "Ton compte regroupera tes personas : les identités que tu incarnes dans les univers."
              : "Les données sont stockées sur le serveur (ton Mac)."}
          </Text>
        </FadeIn>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  wrap: { alignItems: "center", paddingHorizontal: 22, paddingBottom: 40, gap: 18 },
  logo: { fontSize: 54 },
  title: { color: colors.text, fontSize: 30, fontWeight: "900", textAlign: "center", letterSpacing: 0.5 },
  subtitle: { color: colors.muted, fontSize: 14.5, textAlign: "center", marginTop: 4 },
  card: { width: "100%", maxWidth: 400, gap: 14, padding: 18, borderRadius: 22, backgroundColor: colors.panel, borderWidth: 1, borderColor: colors.line },
  tabs: { flexDirection: "row", backgroundColor: colors.bg, borderRadius: 999, padding: 4 },
  tab: { flex: 1, paddingVertical: 9, borderRadius: 999, alignItems: "center" },
  tabOn: { backgroundColor: colors.accent },
  tabText: { color: colors.textSoft, fontWeight: "700", fontSize: 14 },
  input: { fontSize: 16, paddingVertical: 11 },
  error: { color: colors.danger, fontSize: 14, textAlign: "center" },
});
