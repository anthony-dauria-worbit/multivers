import { router } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { ProfileSummary } from "../../../shared/types";
import { PersonaForm, isPersonaIncomplete } from "../components/PersonaForm";
import { FadeIn, PressableScale } from "../components/motion";
import { Avatar, Button, Icon, styles as ui } from "../components/ui";
import { confirm } from "../lib/format";
import { haptic } from "../lib/haptics";
import { useStore } from "../lib/store";
import { colors } from "../lib/theme";

// « Qui incarnes-tu ? » — choix de la persona, comme sur Character.AI.
export default function Personas() {
  const insets = useSafeAreaInsets();
  const account = useStore((s) => s.account);
  const personas = useStore((s) => s.profiles);
  const current = useStore((s) => s.profileId);
  const selectProfile = useStore((s) => s.selectProfile);
  const logout = useStore((s) => s.logout);
  const [form, setForm] = useState<{ id?: string } | null>(personas.length === 0 ? {} : null);
  const [managing, setManaging] = useState(false);

  const choose = async (p: ProfileSummary) => {
    if (managing) return setForm({ id: p.id });
    haptic.light();
    await selectProfile(p.id);
    router.replace("/");
  };

  const signOut = async () => {
    if (!(await confirm("Se déconnecter de ce compte sur cet appareil ?"))) return;
    await logout();
    router.replace("/login");
  };

  return (
    <ScrollView style={ui.screen} contentContainerStyle={[s.wrap, { paddingTop: insets.top + 28 }]} keyboardShouldPersistTaps="handled">
      <View style={s.accountBar}>
        <Text style={ui.muted} numberOfLines={1}>
          Connecté : <Text style={{ color: colors.text, fontWeight: "700" }}>{account?.email ?? `@${account?.username}`}</Text>
        </Text>
        <Pressable onPress={signOut} hitSlop={8}>
          <Text style={{ color: colors.link, fontWeight: "600" }}>Se déconnecter</Text>
        </Pressable>
      </View>

      <FadeIn from="top">
        <Text style={s.logo}>✨ Multivers</Text>
      </FadeIn>
      <FadeIn delay={60}>
        <Text style={s.title}>{form ? (form.id ? "Modifier la persona" : "Nouvelle persona") : "Qui incarnes-tu ?"}</Text>
        {form && !form.id && <Text style={[ui.muted, { textAlign: "center", marginTop: 6 }]}>Décris ton personnage : les autres le traiteront en fonction.</Text>}
        {!form && <Text style={[ui.muted, { textAlign: "center", marginTop: 6 }]}>Chaque persona a ses propres conversations et souvenirs.</Text>}
      </FadeIn>

      {form ? (
        <PersonaForm
          key={form.id ?? "new"}
          personaId={form.id}
          onDone={() => (form.id ? setForm(null) : router.replace("/"))}
          onCancel={personas.length > 0 ? () => setForm(null) : undefined}
        />
      ) : (
        <>
          <View style={s.grid}>
            {personas.map((p, i) => (
              <FadeIn key={p.id} from="scale" delay={i * 70}>
                <PressableScale style={s.item} onPress={() => choose(p)}>
                  <View>
                    <View style={[s.ring, p.id === current && { borderColor: colors.accent }]}>
                      <Avatar info={p} size={84} />
                    </View>
                    {managing && (
                      <View style={s.editBadge}>
                        <Icon name="quill" size={14} color={colors.onAccent} />
                      </View>
                    )}
                  </View>
                  <Text style={[s.itemName, p.id === current && { color: colors.accent }]} numberOfLines={1}>
                    {p.name}
                  </Text>
                  {isPersonaIncomplete(p) ? (
                    <Text style={[s.itemDesc, { color: colors.accent }]}>À compléter</Text>
                  ) : !!p.description && (
                    <Text style={s.itemDesc} numberOfLines={2}>
                      {p.description}
                    </Text>
                  )}
                </PressableScale>
              </FadeIn>
            ))}
            {!managing && (
              <FadeIn from="scale" delay={personas.length * 70}>
                <PressableScale style={s.item} onPress={() => setForm({})}>
                  <View style={s.add}>
                    <Icon name="plus" size={34} color={colors.muted} />
                  </View>
                  <Text style={s.itemName}>Nouvelle</Text>
                </PressableScale>
              </FadeIn>
            )}
          </View>
          {personas.length > 0 && <Button variant="ghost" label={managing ? "Terminé" : "Modifier mes personas"} onPress={() => setManaging(!managing)} />}
        </>
      )}
    </ScrollView>
  );
}

const s = StyleSheet.create({
  wrap: { alignItems: "center", paddingHorizontal: 22, paddingBottom: 40, gap: 20 },
  accountBar: { width: "100%", maxWidth: 420, flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 10 },
  logo: { color: colors.accent, fontSize: 16, fontWeight: "800", letterSpacing: 1, textAlign: "center" },
  title: { color: colors.text, fontSize: 26, fontWeight: "800", textAlign: "center" },
  grid: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 20, maxWidth: 440 },
  item: { alignItems: "center", gap: 6, width: 112 },
  ring: { padding: 3, borderRadius: 50, borderWidth: 2, borderColor: "transparent" },
  itemName: { color: colors.textSoft, fontSize: 15, fontWeight: "700" },
  itemDesc: { color: colors.muted, fontSize: 11.5, textAlign: "center", lineHeight: 15 },
  add: { width: 90, height: 90, borderRadius: 45, borderWidth: 2, borderStyle: "dashed", borderColor: colors.line, alignItems: "center", justifyContent: "center" },
  editBadge: { position: "absolute", right: 2, top: 2, width: 28, height: 28, borderRadius: 14, backgroundColor: colors.accent, alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: colors.bg },
});
