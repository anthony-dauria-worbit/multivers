import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import type { PublicPersona } from "../../../shared/types";
import { FadeIn } from "../components/motion";
import { Avatar, Empty, TopBar, styles as ui } from "../components/ui";
import { api } from "../lib/api";
import { haptic } from "../lib/haptics";
import { useStore } from "../lib/store";
import { colors } from "../lib/theme";

// Annuaire : les personas des autres joueurs dans cet univers. Toucher une persona ouvre la conversation.
export default function Directory() {
  const profileId = useStore((s) => s.profileId);
  const universeId = useStore((s) => s.universeId);
  const universe = useStore((s) => s.data?.universe);
  const showToast = useStore((s) => s.showToast);
  const [list, setList] = useState<PublicPersona[] | null>(null);
  const [q, setQ] = useState("");
  const [opening, setOpening] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      if (!profileId) return;
      api
        .directory(profileId, universeId)
        .then(setList)
        .catch((e) => showToast((e as Error).message));
    }, [profileId, universeId, showToast]),
  );

  const open = async (p: PublicPersona) => {
    if (!profileId || opening) return;
    haptic.light();
    setOpening(p.id);
    try {
      const t = await api.directOpen(profileId, universeId, p.id);
      router.push(`/dm/${t.id}`);
    } catch (e) {
      showToast((e as Error).message);
    } finally {
      setOpening(null);
    }
  };

  const needle = q.trim().toLowerCase();
  const shown = (list ?? []).filter((p) => !needle || [p.name, p.handle, p.description, ...Object.values(p.extra)].join(" ").toLowerCase().includes(needle));
  const details = (p: PublicPersona) => [p.extra.house, p.extra.status || p.role].filter(Boolean).join(" · ");

  return (
    <View style={ui.screen}>
      <TopBar title="Annuaire" subtitle={`Les personas des autres joueurs${universe ? ` · ${universe.name}` : ""}`} back />
      <View style={{ padding: 12 }}>
        <TextInput value={q} onChangeText={setQ} placeholder="Rechercher un nom, une maison…" placeholderTextColor={colors.muted} style={ui.input} autoCorrect={false} />
      </View>
      <FlatList
        data={shown}
        keyExtractor={(p) => p.id}
        keyboardShouldPersistTaps="handled"
        renderItem={({ item: p, index }) => (
          <FadeIn from="bottom" delay={Math.min(index, 8) * 40}>
            <Pressable style={({ pressed }) => [s.row, pressed && { backgroundColor: "rgba(255,255,255,0.03)" }]} onPress={() => router.push(`/player/${p.id}`)}>
              <Avatar info={p} size={48} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={ui.name} numberOfLines={1}>
                  {p.name}
                </Text>
                {!!details(p) && (
                  <Text style={{ color: colors.accent, fontSize: 12.5, fontWeight: "600" }} numberOfLines={1}>
                    {details(p)}
                  </Text>
                )}
                {!!p.description && (
                  <Text style={s.desc} numberOfLines={2}>
                    {p.description}
                  </Text>
                )}
              </View>
              <Pressable onPress={() => open(p)} hitSlop={10} style={s.write}>
                <Text style={{ color: colors.onAccent, fontWeight: "800", fontSize: 13 }}>{opening === p.id ? "…" : "Écrire"}</Text>
              </Pressable>
            </Pressable>
          </FadeIn>
        )}
        ListEmptyComponent={
          list === null ? (
            <Empty text="Chargement…" />
          ) : (
            <Empty emoji="🦉" text={needle ? "Aucune persona ne correspond." : "Aucun autre joueur pour l'instant. Invite quelqu'un depuis ton profil !"} />
          )
        }
      />
    </View>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 14, paddingVertical: 11 },
  desc: { color: colors.textSoft, fontSize: 13.5, marginTop: 2 },
  write: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, backgroundColor: colors.accent },
});
