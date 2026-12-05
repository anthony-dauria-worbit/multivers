import * as Clipboard from "expo-clipboard";
import Constants from "expo-constants";
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Platform, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from "react-native";
import { FadeIn } from "../components/motion";
import { Button, Empty, Icon, TopBar, styles as ui } from "../components/ui";
import { api, type InviteInfo } from "../lib/api";
import { useClock } from "../lib/clock";
import { confirm, timeAgo } from "../lib/format";
import { haptic } from "../lib/haptics";
import { useStore } from "../lib/store";
import { colors } from "../lib/theme";

// Lien d'invitation : la page de connexion de l'interface publiée, avec le code pré-rempli.
function inviteLink(code: string): string {
  const env = process.env.EXPO_PUBLIC_WEB_URL;
  if (env) return `${env.replace(/\/$/, "")}/login?invite=${code}`;
  if (Platform.OS === "web" && typeof window !== "undefined") {
    const base = (Constants.expoConfig?.experiments?.baseUrl as string | undefined) ?? "";
    return `${window.location.origin}${base}/login?invite=${code}`;
  }
  return `invite:${code}`;
}

function status(i: InviteInfo, now: number): { label: string; color: string } {
  if (i.usedAt) return { label: `Utilisée par ${i.usedBy} · ${timeAgo(i.usedAt, now)}`, color: colors.repost };
  if (i.revoked) return { label: "Révoquée", color: colors.muted };
  if (i.expiresAt < now) return { label: "Expirée", color: colors.muted };
  const days = Math.ceil((i.expiresAt - now) / 86_400_000);
  return { label: `En attente · expire dans ${days} jour${days > 1 ? "s" : ""}`, color: colors.accent };
}

// Inviter quelqu'un : lien personnel, à usage unique, valable 7 jours (administrateur uniquement).
export default function Invites() {
  const now = useClock();
  const isAdmin = useStore((s) => s.isAdmin);
  const showToast = useStore((s) => s.showToast);
  const [list, setList] = useState<InviteInfo[] | null>(null);
  const [label, setLabel] = useState("");
  const [fresh, setFresh] = useState<{ code: string; link: string; label: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    if (!isAdmin) return;
    api
      .invites()
      .then(setList)
      .catch((e) => showToast((e as Error).message));
  }, [isAdmin, showToast]);
  useFocusEffect(load);

  const create = async () => {
    setBusy(true);
    try {
      const r = await api.createInvite(label);
      haptic.success();
      setFresh({ code: r.code, link: inviteLink(r.code), label: r.invite.label });
      setLabel("");
      load();
    } catch (e) {
      showToast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const message = (f: { link: string; label: string }) =>
    `${f.label ? `${f.label.replace(/^pour\s+/i, "")}, je` : "Je"} t'invite sur Multivers, le réseau social de nos univers préférés ✨\nCrée ton compte avec ce lien (valable 7 jours, une seule utilisation) :\n${f.link}`;

  const copy = async () => {
    if (!fresh) return;
    await Clipboard.setStringAsync(fresh.link);
    haptic.light();
    showToast("Lien copié", "success");
  };

  const share = async () => {
    if (!fresh) return;
    try {
      await Share.share({ message: message(fresh) });
    } catch {
      // Partage indisponible (certains navigateurs) : on copie le message à la place.
      await Clipboard.setStringAsync(message(fresh));
      showToast("Message d'invitation copié : colle-le dans ta messagerie", "success");
    }
  };

  const revoke = async (i: InviteInfo) => {
    if (!(await confirm(`Révoquer l'invitation${i.label ? ` « ${i.label} »` : ""} ? Le lien ne fonctionnera plus.`))) return;
    try {
      await api.revokeInvite(i.id);
      load();
    } catch (e) {
      showToast((e as Error).message);
    }
  };

  if (!isAdmin)
    return (
      <View style={ui.screen}>
        <TopBar title="Invitations" back />
        <Empty emoji="🔒" text="Seul l'administrateur de Multivers peut inviter de nouvelles personnes." />
      </View>
    );

  return (
    <View style={ui.screen}>
      <TopBar title="Inviter quelqu'un" subtitle="Lien personnel, à usage unique, valable 7 jours" back />
      <ScrollView contentContainerStyle={{ padding: 14, gap: 16, paddingBottom: 60 }} keyboardShouldPersistTaps="handled">
        <View style={s.card}>
          <Text style={s.title}>Nouvelle invitation</Text>
          <TextInput
            value={label}
            onChangeText={setLabel}
            placeholder="Pour qui ? (facultatif, ex. Marie)"
            placeholderTextColor={colors.muted}
            style={ui.input}
            onSubmitEditing={create}
          />
          <Button icon="plus" label={busy ? "Création…" : "Créer le lien d'invitation"} disabled={busy} onPress={create} />
          <Text style={ui.muted}>La personne n’aura qu’à ouvrir le lien et saisir son e-mail : le code est déjà rempli.</Text>
        </View>

        {fresh && (
          <FadeIn from="scale" style={[s.card, s.fresh]}>
            <Text style={s.title}>✓ Lien prêt{fresh.label ? ` · ${fresh.label}` : ""}</Text>
            <Pressable onPress={copy}>
              <Text style={s.link} selectable>
                {fresh.link}
              </Text>
            </Pressable>
            <Text style={ui.muted}>
              Code : <Text style={{ color: colors.text, fontWeight: "800", letterSpacing: 1 }}>{fresh.code}</Text>
            </Text>
            <View style={[ui.row, { gap: 8 }]}>
              <Button style={{ flex: 1 }} icon="send" label="Partager" onPress={share} />
              <Button style={{ flex: 1 }} variant="ghost" icon="comment" label="Copier le lien" onPress={copy} />
            </View>
            <Text style={[ui.muted, { fontSize: 12 }]}>Ce lien n’est affiché qu’une fois : copie-le ou partage-le maintenant.</Text>
          </FadeIn>
        )}

        <View style={{ gap: 8 }}>
          <Text style={s.section}>Mes invitations</Text>
          {list === null ? (
            <Text style={ui.muted}>Chargement…</Text>
          ) : list.length === 0 ? (
            <Text style={ui.muted}>Aucune invitation pour l’instant.</Text>
          ) : (
            list.map((i) => {
              const st = status(i, now);
              const active = !i.usedAt && !i.revoked && i.expiresAt > now;
              return (
                <View key={i.id} style={s.row}>
                  <Icon name="mail" size={18} color={st.color} />
                  <View style={{ flex: 1 }}>
                    <Text style={ui.name}>{i.label || `Invitation …${i.hint}`}</Text>
                    <Text style={{ color: st.color, fontSize: 12.5 }}>{st.label}</Text>
                  </View>
                  {active && (
                    <Pressable onPress={() => revoke(i)} hitSlop={8}>
                      <Text style={{ color: colors.danger, fontWeight: "600", fontSize: 13 }}>Révoquer</Text>
                    </Pressable>
                  )}
                </View>
              );
            })
          )}
        </View>
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  card: { gap: 12, padding: 14, borderRadius: 18, backgroundColor: colors.panel, borderWidth: 1, borderColor: colors.line },
  fresh: { borderColor: colors.repost, backgroundColor: "rgba(63,191,138,0.08)" },
  title: { color: colors.text, fontSize: 16, fontWeight: "800" },
  link: { color: colors.link, fontSize: 14, textDecorationLine: "underline" },
  section: { color: colors.muted, fontSize: 13, fontWeight: "800", textTransform: "uppercase", letterSpacing: 0.6 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, padding: 12, borderRadius: 14, backgroundColor: colors.panel, borderWidth: 1, borderColor: colors.line },
});
