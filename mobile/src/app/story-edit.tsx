import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import type { StoryRole, StoryTemplate } from "../../../shared/types";
import { FadeIn, PressableScale, TypingDots } from "../components/motion";
import { Avatar, Button, Icon, TopBar, styles as ui } from "../components/ui";
import { api } from "../lib/api";
import { confirm, shortName } from "../lib/format";
import { haptic } from "../lib/haptics";
import { useCharacters, useStore } from "../lib/store";
import { PROFILE_COLORS, colors } from "../lib/theme";

const ROLE_EMOJIS = ["🧙", "🦊", "🐍", "🦁", "🦅", "🦡", "🌙", "⚡", "🎩", "👑"];

function Field({ label, hint, required, ...props }: React.ComponentProps<typeof TextInput> & { label: string; hint?: string; required?: boolean }) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={ui.fieldLabel}>
        {label}
        {required && <Text style={{ color: colors.accent }}> *</Text>}
      </Text>
      <TextInput placeholderTextColor={colors.muted} {...props} style={[ui.input, props.multiline && { minHeight: 90, textAlignVertical: "top" }, props.style]} />
      {hint && <Text style={ui.fieldHint}>{hint}</Text>}
    </View>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={s.section}>
      <Text style={s.sectionTitle}>{title}</Text>
      {children}
    </View>
  );
}

// Création / modification d'une histoire originale (« Et si… »).
export default function StoryEdit() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const universeId = useStore((s) => s.universeId);
  const showToast = useStore((s) => s.showToast);
  const chars = useCharacters().filter((c) => !c.custom);
  const [t, setT] = useState<Partial<StoryTemplate>>({ narration: "user", visibility: "private", castIds: [], roles: [] });
  const [loaded, setLoaded] = useState(!id);
  const [assisting, setAssisting] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!id) return;
    api
      .getStory(id)
      .then((x) => {
        setT(x);
        setLoaded(true);
      })
      .catch((e) => showToast((e as Error).message));
  }, [id, showToast]);

  const set = <K extends keyof StoryTemplate>(k: K, v: StoryTemplate[K]) => setT((x) => ({ ...x, [k]: v }));
  const castIds = t.castIds ?? [];
  const roles = t.roles ?? [];
  const toggleCast = (cid: string) => (haptic.tap(), set("castIds", castIds.includes(cid) ? castIds.filter((x) => x !== cid) : [...castIds, cid]));
  const setRole = (i: number, patch: Partial<StoryRole>) => set("roles", roles.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const addRole = () =>
    set("roles", [...roles, { id: Math.random().toString(36).slice(2, 10), name: "", avatar: ROLE_EMOJIS[roles.length % ROLE_EMOJIS.length], color: PROFILE_COLORS[roles.length % PROFILE_COLORS.length], description: "" }]);

  // ✨ L'IA complète titre, prémisse, divergence, époque et scène d'ouverture.
  const assist = async () => {
    haptic.medium();
    setAssisting(true);
    try {
      const r = await api.assistStory({ ...t, universeId });
      setT((x) => ({ ...x, ...r }));
      haptic.success();
    } catch (e) {
      showToast((e as Error).message);
    } finally {
      setAssisting(false);
    }
  };

  const save = async () => {
    if (!t.title?.trim() || !t.premise?.trim()) return showToast("Il faut au moins un titre et une prémisse.");
    if (!castIds.length) return showToast("Choisis au moins un personnage.");
    setSaving(true);
    try {
      const body = { ...t, universeId, roles: roles.filter((r) => r.name.trim()) };
      const saved = id ? await api.updateStory(id, body) : await api.createStory(body);
      haptic.success();
      showToast(id ? "Histoire enregistrée" : "Histoire créée !", "success");
      router.replace(`/story/${saved.id}`);
    } catch (e) {
      showToast((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!id || !(await confirm("Supprimer cette histoire de la bibliothèque ? Les parties déjà commencées par les joueurs restent jouables."))) return;
    try {
      await api.deleteStory(id);
      router.replace("/stories");
    } catch (e) {
      showToast((e as Error).message);
    }
  };

  if (!loaded) return <View style={ui.screen} />;

  return (
    <KeyboardAvoidingView style={ui.screen} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <TopBar title={id ? "Modifier l'histoire" : "Nouvelle histoire"} subtitle="Une réalité alternative à explorer" back />
      <ScrollView contentContainerStyle={{ padding: 14, gap: 16, paddingBottom: 60 }} keyboardShouldPersistTaps="handled">
        <PressableScale onPress={assist} disabled={assisting} style={[s.magic, assisting && { opacity: 0.7 }]}>
          {assisting ? <TypingDots color={colors.onAccent} /> : <Icon name="wand" size={18} color={colors.onAccent} />}
          <View style={{ flex: 1 }}>
            <Text style={s.magicTitle}>{assisting ? "L’IA imagine l’histoire…" : "Compléter avec l’IA"}</Text>
            <Text style={s.magicHint}>Écris juste une idée (ou rien) : l’IA propose titre, divergence, époque et scène d’ouverture.</Text>
          </View>
        </PressableScale>

        <Section title="L'idée">
          <Field label="Prémisse" required value={t.premise ?? ""} onChangeText={(v) => set("premise", v)} placeholder="Et si Harry avait été réparti à Serpentard ?" multiline style={{ minHeight: 60 }} />
          <Field label="Titre" required value={t.title ?? ""} onChangeText={(v) => set("title", v)} placeholder="Ex. : Le Choixpeau hésite" />
          <Field
            label="Ce qui change par rapport au canon"
            value={t.divergence ?? ""}
            onChangeText={(v) => set("divergence", v)}
            placeholder="Les conséquences de la divergence : qui est allié avec qui, ce qui n'arrivera jamais…"
            multiline
          />
          <Field label="Époque et situation de départ" value={t.setting ?? ""} onChangeText={(v) => set("setting", v)} placeholder="Ex. : septembre 1991, premier soir à Poudlard" multiline style={{ minHeight: 60 }} />
        </Section>

        <Section title={`Personnages (${castIds.length})`}>
          <Text style={ui.muted}>Ceux qui joueront un rôle dans l’histoire. Ils restent fidèles à leur caractère, mais vivent la nouvelle réalité.</Text>
          <View style={s.castGrid}>
            {chars.map((c) => {
              const on = castIds.includes(c.id);
              return (
                <Pressable key={c.id} onPress={() => toggleCast(c.id)} style={[s.castItem, on && s.castOn]}>
                  <Avatar info={c} size={40} />
                  <Text style={[s.castName, on && { color: colors.accent }]} numberOfLines={1}>
                    {shortName(c)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </Section>

        <Section title="Rôles proposés aux joueurs">
          <Text style={ui.muted}>Des personas prêtes à jouer pour cette histoire. Les joueurs pourront aussi garder leur propre persona.</Text>
          {roles.map((r, i) => (
            <FadeIn key={r.id} style={s.role}>
              <View style={[ui.row, { gap: 10 }]}>
                <Pressable
                  onPress={() => setRole(i, { avatar: ROLE_EMOJIS[(ROLE_EMOJIS.indexOf(r.avatar) + 1) % ROLE_EMOJIS.length] })}
                  accessibilityLabel="Changer l'emoji"
                >
                  <Avatar info={r} size={44} />
                </Pressable>
                <TextInput value={r.name} onChangeText={(v) => setRole(i, { name: v })} placeholder="Nom du rôle" placeholderTextColor={colors.muted} style={[ui.input, { flex: 1 }]} />
                <Pressable onPress={() => set("roles", roles.filter((_, j) => j !== i))} hitSlop={8}>
                  <Icon name="trash" size={18} color={colors.muted} />
                </Pressable>
              </View>
              <TextInput
                value={r.description}
                onChangeText={(v) => setRole(i, { description: v })}
                placeholder="Qui est-ce ? Physique, caractère, place dans l'histoire…"
                placeholderTextColor={colors.muted}
                multiline
                style={[ui.input, { minHeight: 70, textAlignVertical: "top" }]}
              />
            </FadeIn>
          ))}
          <Button variant="ghost" icon="plus" label="Ajouter un rôle" onPress={addRole} />
        </Section>

        <Section title="Scène d'ouverture">
          <Field
            label="Ce que lit le joueur en commençant"
            value={t.opening ?? ""}
            onChangeText={(v) => set("opening", v)}
            placeholder="Plante le décor et la tension, puis laisse la place au joueur…"
            multiline
            style={{ minHeight: 140 }}
          />
        </Section>

        <Section title="Règles">
          <Text style={ui.fieldLabel}>Narration</Text>
          {(
            [
              ["user", "📖 Le joueur narre tout", "Le joueur écrit le récit ; l'IA ne fait que parler et réagir à travers les personnages."],
              ["shared", "🤝 Narration partagée", "L'IA narre aussi les conséquences et les rebondissements."],
            ] as const
          ).map(([v, label, hint]) => (
            <Pressable key={v} onPress={() => (haptic.tap(), set("narration", v))} style={[s.option, t.narration === v && s.optionOn]}>
              <Text style={[ui.name, t.narration === v && { color: colors.accent }]}>{label}</Text>
              <Text style={ui.muted}>{hint}</Text>
            </Pressable>
          ))}
          <Text style={[ui.fieldLabel, { marginTop: 6 }]}>Visibilité</Text>
          <View style={[ui.row, { gap: 8 }]}>
            {(
              [
                ["private", "🔒 Privée"],
                ["public", "🌍 Partagée"],
              ] as const
            ).map(([v, label]) => (
              <Pressable key={v} onPress={() => (haptic.tap(), set("visibility", v))} style={[s.chip, t.visibility === v && s.optionOn]}>
                <Text style={[ui.name, t.visibility === v && { color: colors.accent }]}>{label}</Text>
              </Pressable>
            ))}
          </View>
          <Text style={ui.fieldHint}>Partagée : visible dans la bibliothèque de tous les comptes de ce serveur, qui pourront la jouer.</Text>
        </Section>

        <Button label={saving ? "Enregistrement…" : id ? "Enregistrer" : "Créer l'histoire"} disabled={saving || assisting} onPress={save} />
        {id && <Button variant="danger" label="Supprimer l'histoire" onPress={remove} />}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  section: { gap: 12, padding: 14, borderRadius: 18, backgroundColor: colors.panel, borderWidth: 1, borderColor: colors.line },
  sectionTitle: { color: colors.text, fontSize: 16, fontWeight: "800" },
  magic: { flexDirection: "row", alignItems: "center", gap: 12, padding: 14, borderRadius: 18, backgroundColor: colors.accent },
  magicTitle: { color: colors.onAccent, fontWeight: "800", fontSize: 15 },
  magicHint: { color: colors.onAccent, opacity: 0.8, fontSize: 12.5, marginTop: 2 },
  castGrid: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  castItem: { width: 70, alignItems: "center", gap: 4, paddingVertical: 8, borderRadius: 14, borderWidth: 1, borderColor: "transparent" },
  castOn: { borderColor: colors.accent, backgroundColor: "#2a2216" },
  castName: { color: colors.textSoft, fontSize: 11.5, fontWeight: "600" },
  role: { gap: 8, padding: 10, borderRadius: 14, backgroundColor: colors.bg, borderWidth: 1, borderColor: colors.line },
  option: { gap: 3, padding: 12, borderRadius: 14, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.bg },
  optionOn: { borderColor: colors.accent, backgroundColor: "#2a2216" },
  chip: { flex: 1, alignItems: "center", padding: 10, borderRadius: 14, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.bg },
});
