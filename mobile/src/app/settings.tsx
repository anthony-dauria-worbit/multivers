import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import type { Persona, StateResponse } from "../../../shared/types";
import { router } from "expo-router";
import { AvatarPicker } from "../components/media";
import { isPersonaIncomplete } from "../components/PersonaForm";
import { Avatar, Button, Field, IconButton, TopBar, styles as ui } from "../components/ui";
import { api } from "../lib/api";
import { confirm, formatCount } from "../lib/format";
import { isImage } from "../lib/images";
import { useStore } from "../lib/store";
import { colors } from "../lib/theme";

const emptyChar = { name: "", handle: "", avatar: "🧙", color: "#5b2c83", bio: "", personality: "", followers: "10000" };
const COLORS = ["#5b2c83", "#7f0909", "#1a472a", "#0e1a40", "#b8860b", "#d63384", "#e8590c", "#343a40"];

export default function Settings() {
  const data = useStore((s) => s.data);
  const universeId = useStore((s) => s.universeId);
  if (!data) return <View style={ui.screen} />;
  // Le formulaire est (ré)initialisé à partir des données du serveur, à chaque changement d'univers.
  return <SettingsForm key={universeId} initial={data} />;
}

function SettingsForm({ initial }: { initial: StateResponse }) {
  const data = useStore((s) => s.data) ?? initial;
  const universes = useStore((s) => s.universes);
  const universeId = useStore((s) => s.universeId);
  const setUniverse = useStore((s) => s.setUniverse);
  const run = useStore((s) => s.run);
  const showToast = useStore((s) => s.showToast);

  // Formulaires locaux, enregistrés sur le serveur avec le bouton « Enregistrer ».
  const [persona, setPersona] = useState<Persona>(initial.state.persona);
  const [followers, setFollowers] = useState(String(initial.state.persona.followers));
  const [context, setContext] = useState(initial.state.context);
  const [nc, setNc] = useState(emptyChar);
  const { universe, state } = data;
  const profile = useStore.getState().profiles.find((x) => x.id === useStore.getState().profileId);

  const save = async () => {
    const res = await run((p, u) =>
      api.settings(p, u, { persona: { handle: persona.handle, role: persona.role, followers: Number(followers) || 0 }, context }),
    );
    if (res) {
      await useStore.getState().loadProfiles(); // nom/avatar/description de la persona ont pu changer
      showToast("Réglages enregistrés", "success");
    }
  };

  const addCharacter = async () => {
    if (!nc.name.trim() || !nc.personality.trim()) return showToast("Il faut au moins un nom et une personnalité.");
    const res = await run((p, u) => api.addCharacter(p, u, { ...nc, followers: Number(nc.followers) || 0 }));
    if (res) {
      showToast(`${nc.name} a rejoint ${universe.appName} !`, "success");
      setNc(emptyChar);
    }
  };

  const reset = async () => {
    if (!(await confirm(`Effacer toutes les publications, conversations, souvenirs et personnages créés dans ${universe.name} pour ce profil ? C'est définitif.`))) return;
    const res = await run((p, u) => api.reset(p, u));
    if (res) {
      setPersona(res.state.persona);
      setFollowers(String(res.state.persona.followers));
      setContext(res.state.context);
    }
  };

  return (
    <View style={ui.screen}>
      <TopBar title="Réglages" subtitle={universe.name} back right={<Button label="Enregistrer" onPress={save} style={{ paddingVertical: 7 }} />} />
      <ScrollView contentContainerStyle={{ paddingBottom: 60 }}>
        <View style={s.section}>
          <Text style={s.h}>Univers</Text>
          <View style={s.chips}>
            {universes.map((u) => (
              <Pressable key={u.id} style={[s.chip, u.id === universeId && s.chipOn]} onPress={() => setUniverse(u.id)}>
                <Text style={{ color: u.id === universeId ? colors.accent : colors.text, fontWeight: "600" }}>
                  {u.emoji} {u.name}
                </Text>
              </Pressable>
            ))}
          </View>
          <Field
            label="Situation de l'histoire"
            value={context}
            onChangeText={setContext}
            multiline
            hint="Moment de l'histoire, événements en cours… Les personnages réagissent en fonction. Ex. : « Le Tournoi des Trois Sorciers vient de commencer »."
          />
          <Pressable onPress={() => setContext(universe.defaultContext)}>
            <Text style={s.link}>Rétablir la situation par défaut</Text>
          </Pressable>
        </View>

        <View style={s.section}>
          <Text style={s.h}>Ma persona</Text>
          <Pressable style={s.personaCard} onPress={() => profile && router.push({ pathname: "/persona-edit", params: { id: profile.id } })}>
            <Avatar info={{ avatar: persona.avatar, color: profile?.color ?? colors.me }} size={52} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={ui.name} numberOfLines={1}>
                {persona.name}
              </Text>
              <Text style={ui.muted} numberOfLines={2}>
                {isPersonaIncomplete(profile) ? "⚠︎ Description à compléter (physique, personnalité, histoire)" : profile?.description || profile?.personality}
              </Text>
            </View>
            <Text style={{ color: colors.link, fontWeight: "700" }}>Modifier ›</Text>
          </Pressable>
          <Text style={ui.muted}>Nom, photo, physique, personnalité, histoire et détails de l’univers (maison…) se modifient dans la fiche de ta persona.</Text>
          <Text style={[s.h, { marginTop: 8 }]}>Dans {universe.name}</Text>
          <Field label="Pseudo" value={persona.handle} autoCapitalize="none" onChangeText={(v) => setPersona({ ...persona, handle: v.replace(/^@/, "").replace(/\s/g, "_") })} />
          <Field label="Mon rôle dans l'univers" value={persona.role} multiline hint="Ce que les autres savent de toi ici (statut, réputation…)" onChangeText={(v) => setPersona({ ...persona, role: v })} />
          <Field label="Abonnés" value={followers} keyboardType="number-pad" onChangeText={setFollowers} hint="Sans limite : plus tu as d'abonnés, plus tes publications font réagir." />
          <View style={s.chips}>
            {[100, 10_000, 500_000, 10_000_000].map((n) => (
              <Pressable key={n} style={s.chip} onPress={() => setFollowers(String(n))}>
                <Text style={{ color: colors.text }}>{formatCount(n)}</Text>
              </Pressable>
            ))}
          </View>
          <Button label="Enregistrer" onPress={save} />
        </View>

        <View style={s.section}>
          <Text style={s.h}>Créer un personnage</Text>
          <AvatarPicker value={nc.avatar} color={nc.color} size={80} onChange={(avatar) => setNc({ ...nc, avatar })} onReset={() => setNc({ ...nc, avatar: "🧙" })} />
          <View style={[ui.row, { gap: 10 }]}>
            {!isImage(nc.avatar) && (
              <View style={{ width: 70 }}>
                <Field label="Emoji" value={nc.avatar} onChangeText={(v) => setNc({ ...nc, avatar: v })} style={{ textAlign: "center", fontSize: 20 }} />
              </View>
            )}
            <Field label="Nom" value={nc.name} placeholder="Ex. : Viktor Krum" onChangeText={(v) => setNc({ ...nc, name: v })} />
          </View>
          <Field label="Pseudo" value={nc.handle} autoCapitalize="none" placeholder="viktor.krum" onChangeText={(v) => setNc({ ...nc, handle: v })} />
          <View style={s.chips}>
            {COLORS.map((c) => (
              <Pressable key={c} onPress={() => setNc({ ...nc, color: c })} style={[s.color, { backgroundColor: c }, nc.color === c && { borderWidth: 3, borderColor: colors.text }]} />
            ))}
          </View>
          <Field label="Bio publique" value={nc.bio} onChangeText={(v) => setNc({ ...nc, bio: v })} />
          <Field label="Personnalité" value={nc.personality} multiline placeholder="Caractère, façon d'écrire, relations avec les autres…" onChangeText={(v) => setNc({ ...nc, personality: v })} />
          <Field label="Abonnés" value={nc.followers} keyboardType="number-pad" onChangeText={(v) => setNc({ ...nc, followers: v })} />
          <Button label="Ajouter le personnage" onPress={addCharacter} />
          {state.customCharacters.map((c) => (
            <View key={c.id} style={[ui.row, { gap: 10 }]}>
              <Avatar info={c} size={36} />
              <Text style={[ui.name, { flex: 1 }]}>
                {c.name} <Text style={ui.handle}>@{c.handle}</Text>
              </Text>
              <IconButton name="trash" label="Supprimer" onPress={() => run((p, u) => api.removeCharacter(p, u, c.id))} />
            </View>
          ))}
        </View>

        <View style={s.section}>
          <Text style={s.h}>Données</Text>
          <Text style={ui.muted}>Les données de ce profil sont enregistrées sur le serveur (ton Mac) : tu les retrouves sur tous tes appareils.</Text>
          <Button variant="danger" label={`Réinitialiser ${universe.name}`} onPress={reset} />
        </View>
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  personaCard: { flexDirection: "row", alignItems: "center", gap: 12, padding: 12, borderRadius: 14, backgroundColor: colors.panel, borderWidth: 1, borderColor: colors.line },
  section: { padding: 14, gap: 12, borderBottomWidth: 1, borderBottomColor: colors.line },
  h: { color: colors.text, fontSize: 17, fontWeight: "800" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.panel },
  chipOn: { borderColor: colors.accent },
  color: { width: 30, height: 30, borderRadius: 15 },
  link: { color: colors.link, fontWeight: "600", fontSize: 13.5 },
});
