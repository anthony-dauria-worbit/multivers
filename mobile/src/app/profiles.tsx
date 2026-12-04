import { router } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { ProfileSummary } from "../../../shared/types";
import { AvatarPicker } from "../components/media";
import { FadeIn, PressableScale } from "../components/motion";
import { Avatar, Button, Icon, styles as ui } from "../components/ui";
import { api } from "../lib/api";
import { confirm } from "../lib/format";
import { haptic } from "../lib/haptics";
import { useStore } from "../lib/store";
import { PROFILE_COLORS, colors } from "../lib/theme";

const EMOJIS = ["🧙", "🦊", "🐉", "🦉", "🌙", "⚡", "🐍", "🦁", "🦅", "🦡", "🌸", "🎩", "👑", "🐺", "🍀", "😎"];

type Draft = { id?: string; name: string; avatar: string; color: string; description: string };
const emptyDraft = (): Draft => ({ name: "", avatar: EMOJIS[0], color: PROFILE_COLORS[0], description: "" });

// Formulaire de création / modification d'une persona.
function PersonaForm({ initial, onDone, canCancel }: { initial: Draft; onDone: () => void; canCancel: boolean }) {
  const loadProfiles = useStore((s) => s.loadProfiles);
  const selectProfile = useStore((s) => s.selectProfile);
  const current = useStore((s) => s.profileId);
  const showToast = useStore((s) => s.showToast);
  const [d, setD] = useState(initial);
  const editing = !!initial.id;

  const save = async () => {
    if (!d.name.trim()) return showToast("Donne un nom à ta persona.");
    try {
      if (editing) {
        await api.updateProfile(initial.id!, d);
        await loadProfiles();
        if (initial.id === current) await useStore.getState().refresh();
        showToast("Persona enregistrée", "success");
        onDone();
      } else {
        const p = await api.createProfile(d);
        await loadProfiles();
        haptic.success();
        await selectProfile(p.id);
        router.replace("/");
      }
    } catch (e) {
      showToast((e as Error).message);
    }
  };

  const remove = async () => {
    if (!initial.id || !(await confirm(`Supprimer la persona « ${initial.name} » et toutes ses données (publications, conversations, souvenirs) ? C’est définitif.`))) return;
    try {
      await api.deleteProfile(initial.id);
      if (initial.id === current) await selectProfile(null);
      await loadProfiles();
      onDone();
    } catch (e) {
      showToast((e as Error).message);
    }
  };

  return (
    <FadeIn style={s.form}>
      <AvatarPicker value={d.avatar} color={d.color} onChange={(avatar) => setD({ ...d, avatar })} onReset={() => setD({ ...d, avatar: EMOJIS[0] })} />
      <TextInput value={d.name} onChangeText={(name) => setD({ ...d, name })} placeholder="Nom de la persona (ex. Léa Moreau)" placeholderTextColor={colors.muted} style={[ui.input, { textAlign: "center", fontSize: 18 }]} />
      <View style={s.choices}>
        {EMOJIS.map((e) => (
          <Pressable key={e} onPress={() => (haptic.tap(), setD({ ...d, avatar: e }))} style={[s.choice, d.avatar === e && s.choiceOn]}>
            <Text style={{ fontSize: 22 }}>{e}</Text>
          </Pressable>
        ))}
      </View>
      <View style={s.choices}>
        {PROFILE_COLORS.map((c) => (
          <Pressable key={c} onPress={() => setD({ ...d, color: c })} style={[s.color, { backgroundColor: c }, d.color === c && s.colorOn]} />
        ))}
      </View>
      <View style={{ gap: 6 }}>
        <Text style={ui.fieldLabel}>Qui es-tu ? (les personnages le sauront)</Text>
        <TextInput
          value={d.description}
          onChangeText={(description) => setD({ ...d, description })}
          placeholder="Ex. : Élève de 6e année à Gryffondor, transférée de Beauxbâtons, passionnée de potions et un peu rebelle."
          placeholderTextColor={colors.muted}
          multiline
          style={[ui.input, { minHeight: 90, textAlignVertical: "top" }]}
        />
      </View>
      <Button label={editing ? "Enregistrer" : "Créer la persona"} onPress={save} />
      {canCancel && <Button variant="ghost" label="Annuler" onPress={onDone} />}
      {editing && <Button variant="danger" label="Supprimer cette persona" onPress={remove} />}
    </FadeIn>
  );
}

// « Qui incarnes-tu ? » — choix de la persona, comme sur Character.AI.
export default function Personas() {
  const insets = useSafeAreaInsets();
  const account = useStore((s) => s.account);
  const personas = useStore((s) => s.profiles);
  const current = useStore((s) => s.profileId);
  const selectProfile = useStore((s) => s.selectProfile);
  const logout = useStore((s) => s.logout);
  const [form, setForm] = useState<Draft | null>(personas.length === 0 ? emptyDraft() : null);
  const [managing, setManaging] = useState(false);

  const choose = async (p: ProfileSummary) => {
    if (managing) return setForm({ id: p.id, name: p.name, avatar: p.avatar, color: p.color, description: p.description ?? "" });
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
          Connecté : <Text style={{ color: colors.text, fontWeight: "700" }}>@{account?.username}</Text>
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
        {!form && <Text style={[ui.muted, { textAlign: "center", marginTop: 6 }]}>Chaque persona a ses propres conversations et souvenirs.</Text>}
      </FadeIn>

      {form ? (
        <PersonaForm key={form.id ?? "new"} initial={form} canCancel={personas.length > 0} onDone={() => setForm(null)} />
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
                  {!!p.description && (
                    <Text style={s.itemDesc} numberOfLines={2}>
                      {p.description}
                    </Text>
                  )}
                </PressableScale>
              </FadeIn>
            ))}
            {!managing && (
              <FadeIn from="scale" delay={personas.length * 70}>
                <PressableScale style={s.item} onPress={() => setForm(emptyDraft())}>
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
  form: { width: "100%", maxWidth: 400, gap: 16 },
  choices: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 6 },
  choice: { width: 42, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center" },
  choiceOn: { backgroundColor: colors.panel2, borderWidth: 1, borderColor: colors.accent },
  color: { width: 30, height: 30, borderRadius: 15 },
  colorOn: { borderWidth: 3, borderColor: colors.text },
});
