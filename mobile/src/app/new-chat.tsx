import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { Avatar, Button, Icon, TopBar, styles as ui } from "../components/ui";
import { api } from "../lib/api";
import { useCharacters, useStore } from "../lib/store";
import { colors } from "../lib/theme";

// Choix des personnages : un seul = conversation privée ; plusieurs = groupe.
// Avec ?conv=<id>, modifie les membres d'un groupe existant.
export default function NewChat() {
  const params = useLocalSearchParams<{ group?: string; conv?: string }>();
  const chars = useCharacters();
  const run = useStore((s) => s.run);
  const existing = useStore((s) => s.data?.state.conversations.find((c) => c.id === params.conv));
  const groupMode = !!params.group || !!existing;
  const [selected, setSelected] = useState<string[]>(existing?.participantIds ?? []);
  const [title, setTitle] = useState(existing?.title ?? "");
  const [q, setQ] = useState("");
  const query = q.trim().toLowerCase();
  const list = chars.filter((c) => !query || `${c.name} ${c.handle}`.toLowerCase().includes(query));

  const open = async (ids: string[]) => {
    const res = await run((p, u) => api.openConversation(p, u, ids, title.trim() || undefined));
    if (res) router.replace(`/chat/${res.conversationId}`);
  };

  const save = async () => {
    if (!existing) return open(selected);
    await run((p, u) => api.updateConversation(p, u, existing.id, { title: title.trim() || undefined, participantIds: selected }));
    router.back();
  };

  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  return (
    <View style={ui.screen}>
      <TopBar title={existing ? "Modifier le groupe" : groupMode ? "Nouveau groupe" : "Nouveau message"} subtitle={groupMode ? `${selected.length} membre(s) sélectionné(s)` : "Choisis un personnage"} back />
      {groupMode && (
        <View style={{ padding: 12, gap: 10, borderBottomWidth: 1, borderBottomColor: colors.line }}>
          <TextInput value={title} onChangeText={setTitle} placeholder="Nom du groupe (ex. : Révisions de Potions)" placeholderTextColor={colors.muted} style={ui.input} />
          <Button label={existing ? "Enregistrer" : "Créer le groupe"} disabled={selected.length < (existing ? 1 : 2)} onPress={save} />
          {!existing && selected.length < 2 && <Text style={ui.muted}>Choisis au moins deux personnages.</Text>}
        </View>
      )}
      <TextInput value={q} onChangeText={setQ} placeholder="Rechercher…" placeholderTextColor={colors.muted} style={[ui.input, { margin: 12 }]} />
      <FlatList
        data={list}
        keyExtractor={(c) => c.id}
        renderItem={({ item: c }) => {
          const on = selected.includes(c.id);
          return (
            <Pressable style={({ pressed }) => [s.row, pressed && { backgroundColor: "rgba(255,255,255,0.03)" }]} onPress={() => (groupMode ? toggle(c.id) : open([c.id]))}>
              <Avatar info={c} size={40} />
              <View style={{ flex: 1 }}>
                <Text style={ui.name}>{c.name}</Text>
                <Text style={ui.handle}>@{c.handle}</Text>
              </View>
              {groupMode && <View style={[s.check, on && s.checkOn]}>{on && <Icon name="check" size={16} color={colors.onAccent} />}</View>}
            </Pressable>
          );
        }}
      />
    </View>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: "row", gap: 12, alignItems: "center", paddingHorizontal: 14, paddingVertical: 9 },
  check: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: colors.line, alignItems: "center", justifyContent: "center" },
  checkOn: { backgroundColor: colors.accent, borderColor: colors.accent },
});
