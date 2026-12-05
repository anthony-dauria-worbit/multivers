import { router } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { CodeInput } from "../components/CodeInput";
import { FadeIn } from "../components/motion";
import { Button, styles as ui } from "../components/ui";
import { api } from "../lib/api";
import { haptic } from "../lib/haptics";
import { useStore } from "../lib/store";
import { colors } from "../lib/theme";

// Migration : un ancien compte (mot de passe) rattache et vérifie une adresse e-mail.
export default function LinkEmail() {
  const insets = useSafeAreaInsets();
  const account = useStore((s) => s.account);
  const startSession = useStore((s) => s.startSession);
  const logout = useStore((s) => s.logout);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"email" | "code">("email");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const send = async () => {
    setError(null);
    setBusy(true);
    try {
      await api.linkEmailRequest(email.trim());
      setStep("code");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const verify = async (c = code) => {
    if (c.length !== 6 || busy) return;
    setError(null);
    setBusy(true);
    try {
      const r = await api.linkEmailVerify(email.trim(), c);
      await startSession(r);
      haptic.success();
      useStore.getState().showToast("Adresse vérifiée : tu te connecteras désormais par e-mail", "success");
      router.replace("/profiles");
    } catch (e) {
      setCode("");
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView style={ui.screen} contentContainerStyle={[s.wrap, { paddingTop: insets.top + 48 }]} keyboardShouldPersistTaps="handled">
      <FadeIn style={s.card}>
        <Text style={s.title}>Une dernière étape, @{account?.username}</Text>
        <Text style={ui.muted}>La connexion se fait maintenant par e-mail, avec un code à usage unique. Rattache une adresse pour garder ton compte et tes personas.</Text>
        {step === "email" ? (
          <>
            <TextInput
              value={email}
              onChangeText={setEmail}
              placeholder="toi@exemple.fr"
              placeholderTextColor={colors.muted}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              autoComplete="email"
              autoFocus
              onSubmitEditing={send}
              style={[ui.input, { fontSize: 16 }]}
            />
            {error && <Text style={s.error}>⚠ {error}</Text>}
            <Button label={busy ? "Envoi…" : "Recevoir le code"} disabled={busy || !email.includes("@")} onPress={send} />
          </>
        ) : (
          <>
            <Text style={ui.muted}>Code envoyé à {email.trim()}.</Text>
            <CodeInput value={code} onChange={setCode} onComplete={(v) => void verify(v)} error={!!error} />
            {error && <Text style={s.error}>⚠ {error}</Text>}
            <Button label={busy ? "Vérification…" : "Valider"} disabled={busy || code.length !== 6} onPress={() => verify()} />
            <Pressable onPress={() => setStep("email")}>
              <Text style={s.link}>‹ Changer d’adresse</Text>
            </Pressable>
          </>
        )}
        <Pressable onPress={async () => (await logout(), router.replace("/login"))}>
          <Text style={[s.link, { color: colors.muted }]}>Se déconnecter</Text>
        </Pressable>
      </FadeIn>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  wrap: { alignItems: "center", paddingHorizontal: 22, paddingBottom: 40 },
  card: { width: "100%", maxWidth: 400, gap: 14, padding: 18, borderRadius: 22, backgroundColor: colors.panel, borderWidth: 1, borderColor: colors.line },
  title: { color: colors.text, fontSize: 20, fontWeight: "800" },
  error: { color: colors.danger, fontSize: 14, textAlign: "center" },
  link: { color: colors.link, fontWeight: "600", fontSize: 14, textAlign: "center" },
});
