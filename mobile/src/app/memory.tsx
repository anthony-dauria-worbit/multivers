import { ScrollView, StyleSheet, Text, View } from "react-native";
import type { Fact } from "../../../shared/types";
import { Avatar, Empty, IconButton, TopBar, styles as ui } from "../components/ui";
import { api } from "../lib/api";
import { shortName } from "../lib/format";
import { useCharacters, useStore } from "../lib/store";
import { colors } from "../lib/theme";

// La mémoire est automatique : rien à épingler. Cet écran permet seulement de voir
// ce que les personnages ont retenu, et d'oublier un souvenir si besoin.
export default function Memory() {
  const facts = useStore((s) => s.data?.state.memory) ?? [];
  const run = useStore((s) => s.run);
  const chars = useCharacters();

  const groups = new Map<string, Fact[]>();
  for (const f of [...facts].reverse()) {
    const key = f.knownBy === "all" ? "all" : [...f.knownBy].sort().join(",");
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  const entries = [...groups.entries()].sort(([a], [b]) => (a === "all" ? -1 : b === "all" ? 1 : 0));

  return (
    <View style={ui.screen}>
      <TopBar title="Mémoire" subtitle={`${facts.length} souvenirs`} back />
      <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>
        <Text style={s.intro}>
          Les personnages retiennent d’eux-mêmes ce qui compte dans vos échanges : confidences, promesses, événements, préférences… Chaque souvenir n’est connu que des
          personnages présents à ce moment-là. Les longues conversations sont aussi résumées automatiquement.
        </Text>
        {facts.length === 0 && <Empty emoji="🧠" text="Aucun souvenir pour l'instant. Discute avec les personnages ou publie quelque chose : ils retiendront ce qui compte." />}
        {entries.map(([key, list]) => {
          const members = key === "all" ? [] : key.split(",").map((id) => chars.find((c) => c.id === id)).filter((c) => c !== undefined);
          return (
            <View key={key} style={s.group}>
              <View style={[ui.row, { gap: 8, marginBottom: 8 }]}>
                {key === "all" ? (
                  <Text style={s.groupTitle}>🌍 Public — tout le monde le sait</Text>
                ) : (
                  <>
                    <View style={[ui.row, { gap: -8 }]}>
                      {members.slice(0, 4).map((m) => (
                        <Avatar key={m.id} info={m} size={26} />
                      ))}
                    </View>
                    <Text style={s.groupTitle} numberOfLines={1}>
                      🔒 Connu de {members.map((m) => shortName(m)).join(", ") || "personnages supprimés"}
                    </Text>
                  </>
                )}
              </View>
              {list.map((f) => (
                <View key={f.id} style={s.fact}>
                  <Text style={s.factText}>{f.text}</Text>
                  <IconButton name="trash" label="Oublier" color={colors.muted} onPress={() => run((p, u) => api.forget(p, u, f.id))} />
                </View>
              ))}
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  intro: { color: colors.textSoft, fontSize: 14, lineHeight: 20, padding: 14, borderBottomWidth: 1, borderBottomColor: colors.line },
  group: { padding: 14, borderBottomWidth: 1, borderBottomColor: colors.line },
  groupTitle: { color: colors.text, fontWeight: "700", fontSize: 14, flex: 1 },
  fact: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: colors.panel, borderRadius: 12, paddingLeft: 12, marginBottom: 6 },
  factText: { color: colors.text, fontSize: 14.5, lineHeight: 20, flex: 1, paddingVertical: 10 },
});
