import { router } from "expo-router";
import { useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { Shell } from "../components/Shell";
import { Avatar, Button, Icon, TopBar, Verified, styles as ui } from "../components/ui";
import { formatCount } from "../lib/format";
import { useCharacters } from "../lib/store";
import { colors } from "../lib/theme";

export default function Characters() {
  const chars = useCharacters();
  const [q, setQ] = useState("");
  const query = q.trim().toLowerCase();
  const list = chars.filter((c) => !query || `${c.name} ${c.handle} ${c.bio}`.toLowerCase().includes(query));
  return (
    <Shell fab>
      <TopBar title="Personnages" subtitle={`${list.length} comptes`} />
      <FlatList
        style={ui.screen}
        data={list}
        keyExtractor={(c) => c.id}
        ListHeaderComponent={
          <View style={s.search}>
            <Icon name="search" size={18} color={colors.muted} />
            <TextInput value={q} onChangeText={setQ} placeholder="Rechercher un personnage…" placeholderTextColor={colors.muted} style={s.searchInput} />
          </View>
        }
        renderItem={({ item: c }) => (
          <Pressable style={({ pressed }) => [s.row, pressed && { backgroundColor: "rgba(255,255,255,0.03)" }]} onPress={() => router.push(`/character/${c.id}`)}>
            <Avatar info={c} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <View style={[ui.row, { gap: 4 }]}>
                <Text style={ui.name} numberOfLines={1}>
                  {c.name}
                </Text>
                {c.verified && <Verified />}
                {c.custom && <Text style={ui.badgeMe}>perso</Text>}
              </View>
              <Text style={ui.handle}>
                @{c.handle} · {formatCount(c.followers)} abonnés
              </Text>
              <Text style={s.bio} numberOfLines={2}>
                {c.bio}
              </Text>
            </View>
          </Pressable>
        )}
        ListFooterComponent={
          <View style={{ padding: 14 }}>
            <Button variant="ghost" icon="plus" label="Créer un personnage" onPress={() => router.push("/settings")} />
          </View>
        }
        contentContainerStyle={{ paddingBottom: 90 }}
      />
    </Shell>
  );
}

const s = StyleSheet.create({
  search: { flexDirection: "row", alignItems: "center", gap: 8, margin: 12, paddingHorizontal: 14, paddingVertical: 9, borderRadius: 999, backgroundColor: colors.panel2 },
  searchInput: { flex: 1, color: colors.text, fontSize: 15, outlineStyle: "none" } as object,
  row: { flexDirection: "row", gap: 12, alignItems: "center", paddingHorizontal: 14, paddingVertical: 10 },
  bio: { color: colors.textSoft, fontSize: 14, marginTop: 2 },
});
