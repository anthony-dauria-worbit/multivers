import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { CodeInput } from "../components/CodeInput";
import { FadeIn } from "../components/motion";
import { Button, styles as ui } from "../components/ui";
import { api } from "../lib/api";
import { haptic } from "../lib/haptics";
import { useStore } from "../lib/store";
import { colors } from "../lib/theme";

const RESEND_DELAY = 45;

// Connexion sans mot de passe : e-mail → code à usage unique reçu par e-mail.
export default function Login() {
  const insets = useSafeAreaInsets();
  // Lien d'invitation : …/login?invite=XXXX-XXXX-XXXX → code pré-rempli.
  const params = useLocalSearchParams<{ invite?: string }>();
  const [invitation, setInvitation] = useState<{ valid: boolean; invitedBy: string | null } | null>(null);
  const startSession = useStore((s) => s.startSession);
  const [step, setStep] = useState<"email" | "code" | "legacy">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [inviteCode, setInviteCode] = useState(typeof params.invite === "string" ? params.invite : "");
  const [inviteRequired, setInviteRequired] = useState(false);
  const [emailConfigured, setEmailConfigured] = useState(true);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    api
      .authConfig()
      .then((c) => {
        setInviteRequired(c.inviteRequired);
        setEmailConfigured(c.emailConfigured);
      })
      .catch(() => {});
  }, []);
  useEffect(() => {
    if (typeof params.invite !== "string" || !params.invite) return;
    api
      .checkInvite(params.invite)
      .then(setInvitation)
      .catch(() => {});
  }, [params.invite]);
  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const fail = (e: unknown) => {
    haptic.medium();
    setError((e as Error).message);
  };

  const sendCode = async () => {
    setError(null);
    setBusy(true);
    try {
      await api.requestCode(email.trim());
      haptic.success();
      setStep("code");
      setCode("");
      setCooldown(RESEND_DELAY);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const verify = async (c = code) => {
    if (c.length !== 6 || busy) return;
    setError(null);
    setBusy(true);
    try {
      const r = await api.verifyCode({ email: email.trim(), code: c, inviteCode: inviteCode.trim() || undefined });
      await startSession(r);
      haptic.success();
      router.replace("/profiles");
    } catch (e) {
      setCode("");
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const legacy = async () => {
    setError(null);
    setBusy(true);
    try {
      const r = await api.legacyLogin({ username: username.trim(), password });
      await startSession(r);
      router.replace("/link-email");
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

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

        <FadeIn key={step} delay={60} style={s.card}>
          {step === "email" && (
            <>
              {invitation &&
                (invitation.valid ? (
                  <View style={s.invited}>
                    <Text style={{ color: colors.repost, fontWeight: "800" }}>✓ Tu es invité·e{invitation.invitedBy ? ` par ${invitation.invitedBy}` : ""}</Text>
                    <Text style={ui.muted}>Saisis ton e-mail pour créer ton compte.</Text>
                  </View>
                ) : (
                  <Text style={s.error}>⚠ Ce lien d’invitation est expiré ou a déjà été utilisé. Demande-en un nouveau.</Text>
                ))}
              <Text style={s.cardTitle}>Connexion ou inscription</Text>
              <Text style={ui.muted}>Pas de mot de passe : on t’envoie un code à usage unique par e-mail.</Text>
              <View style={{ gap: 6 }}>
                <Text style={ui.fieldLabel}>Adresse e-mail</Text>
                <TextInput
                  value={email}
                  onChangeText={setEmail}
                  placeholder="toi@exemple.fr"
                  placeholderTextColor={colors.muted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="email-address"
                  textContentType="emailAddress"
                  autoComplete="email"
                  autoFocus
                  onSubmitEditing={sendCode}
                  style={[ui.input, s.input]}
                />
              </View>
              {inviteRequired && !invitation?.valid && (
                <View style={{ gap: 6 }}>
                  <Text style={ui.fieldLabel}>Code d’invitation (nouveau compte uniquement)</Text>
                  <TextInput value={inviteCode} onChangeText={setInviteCode} placeholder="Demande-le à l’administrateur" placeholderTextColor={colors.muted} autoCapitalize="none" style={[ui.input, s.input]} />
                </View>
              )}
              {error && <Text style={s.error}>⚠ {error}</Text>}
              <Button label={busy ? "Envoi…" : "Recevoir mon code"} disabled={busy || !email.includes("@")} onPress={sendCode} />
              <Pressable onPress={() => (setError(null), setStep("legacy"))} hitSlop={6}>
                <Text style={s.link}>J’avais un compte avec mot de passe</Text>
              </Pressable>
            </>
          )}

          {step === "code" && (
            <>
              <Text style={s.cardTitle}>Saisis ton code</Text>
              <Text style={ui.muted}>
                Envoyé à <Text style={{ color: colors.text, fontWeight: "700" }}>{email.trim()}</Text>. Valable 10 minutes.
              </Text>
              {!emailConfigured && (
                <Text style={s.devNote}>Mode local : l’envoi d’e-mails n’est pas configuré, le code s’affiche dans le terminal du serveur.</Text>
              )}
              <CodeInput value={code} onChange={setCode} onComplete={(v) => void verify(v)} error={!!error} />
              {error && <Text style={s.error}>⚠ {error}</Text>}
              <Button label={busy ? "Vérification…" : "Me connecter"} disabled={busy || code.length !== 6} onPress={() => verify()} />
              <View style={[ui.row, { justifyContent: "space-between" }]}>
                <Pressable onPress={() => (setStep("email"), setError(null))} hitSlop={6}>
                  <Text style={s.link}>‹ Changer d’adresse</Text>
                </Pressable>
                <Pressable onPress={sendCode} disabled={cooldown > 0 || busy} hitSlop={6}>
                  <Text style={[s.link, cooldown > 0 && { color: colors.muted }]}>{cooldown > 0 ? `Renvoyer (${cooldown} s)` : "Renvoyer le code"}</Text>
                </Pressable>
              </View>
            </>
          )}

          {step === "legacy" && (
            <>
              <Text style={s.cardTitle}>Ancien compte</Text>
              <Text style={ui.muted}>La connexion par mot de passe sert une dernière fois, pour rattacher une adresse e-mail à ton compte et retrouver tes personas.</Text>
              <TextInput value={username} onChangeText={setUsername} placeholder="Identifiant" placeholderTextColor={colors.muted} autoCapitalize="none" autoCorrect={false} style={[ui.input, s.input]} />
              <TextInput value={password} onChangeText={setPassword} placeholder="Mot de passe" placeholderTextColor={colors.muted} secureTextEntry onSubmitEditing={legacy} style={[ui.input, s.input]} />
              {error && <Text style={s.error}>⚠ {error}</Text>}
              <Button label={busy ? "…" : "Continuer"} disabled={busy || !username || !password} onPress={legacy} />
              <Pressable onPress={() => (setStep("email"), setError(null))} hitSlop={6}>
                <Text style={s.link}>‹ Retour à la connexion par e-mail</Text>
              </Pressable>
            </>
          )}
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
  cardTitle: { color: colors.text, fontSize: 18, fontWeight: "800" },
  input: { fontSize: 16, paddingVertical: 11 },
  error: { color: colors.danger, fontSize: 14, textAlign: "center" },
  link: { color: colors.link, fontWeight: "600", fontSize: 14, textAlign: "center" },
  invited: { gap: 4, padding: 12, borderRadius: 12, backgroundColor: "rgba(63,191,138,0.1)", borderWidth: 1, borderColor: colors.repost },
  devNote: { color: colors.accent, fontSize: 12.5, backgroundColor: "#2a2216", padding: 10, borderRadius: 10 },
});
