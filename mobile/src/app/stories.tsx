import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import type { StoryTemplate } from "../../../shared/types";
import { Cast } from "../components/Cast";
import { FadeIn, PressableScale, Pulse } from "../components/motion";
import { Shell } from "../components/Shell";
import { Button, Empty, Icon, TopBar, styles as ui } from "../components/ui";
import { api } from "../lib/api";
import { useClock } from "../lib/clock";
import { timeAgo } from "../lib/format";
import { useStore } from "../lib/store";
import { colors } from "../lib/theme";

function StoryCard({ t, index }: { t: StoryTemplate; index: number }) {
  const account = useStore((s) => s.account);
  return (
    <FadeIn from="bottom" delay={Math.min(index, 6) * 50}>
      <PressableScale style={s.card} onPress={() => router.push(`/story/${t.id}`)} scaleTo={0.98}>
        <View style={[ui.row, { justifyContent: "space-between", gap: 8 }]}>
          <Text style={s.cardTitle} numberOfLines={2}>
            {t.title}
          </Text>
          {t.visibility === "private" && <Text style={s.badge}>🔒 Privée</Text>}
        </View>
        <Text style={s.premise} numberOfLines={3}>
          {t.premise}
        </Text>
        <View style={[ui.row, { justifyContent: "space-between", marginTop: 4 }]}>
          <Cast ids={t.castIds} />
          <Text style={ui.muted}>
            {t.authorAccountId === account?.id ? "Par toi" : `Par ${t.authorName}`} · {t.plays} partie{t.plays > 1 ? "s" : ""}
          </Text>
        </View>
      </PressableScale>
    </FadeIn>
  );
}

export default function Stories() {
  const now = useClock();
  const universeId = useStore((s) => s.universeId);
  const runs = useStore((s) => s.data?.state.stories) ?? [];
  const showToast = useStore((s) => s.showToast);
  const [library, setLibrary] = useState<StoryTemplate[] | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    api
      .listStories(universeId)
      .then(setLibrary)
      .catch((e) => showToast((e as Error).message))
      .finally(() => setLoading(false));
  }, [universeId, showToast]);
  useFocusEffect(load);

  return (
    <Shell>
      <TopBar
        title="Histoires"
        subtitle="Vis tes « Et si… » dans l'univers"
        right={
          <Pressable onPress={() => router.push("/story-edit")} hitSlop={8} style={s.newBtn}>
            <Icon name="plus" size={16} color={colors.onAccent} />
            <Text style={{ color: colors.onAccent, fontWeight: "800" }}>Créer</Text>
          </Pressable>
        }
      />
      <ScrollView style={ui.screen} contentContainerStyle={{ padding: 14, gap: 14, paddingBottom: 100 }} refreshControl={<RefreshControl refreshing={loading} onRefresh={load} tintColor={colors.accent} />}>
        {runs.length > 0 && (
          <View style={{ gap: 10 }}>
            <Text style={s.section}>Mes histoires en cours</Text>
            {runs.map((r) => {
              const last = r.entries[r.entries.length - 1];
              return (
                <PressableScale key={r.id} style={s.run} onPress={() => router.push(`/story-run/${r.id}`)} scaleTo={0.98}>
                  <Icon name="book" size={22} color={colors.accent} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={ui.name} numberOfLines={1}>
                      {r.title}
                    </Text>
                    {r.pending ? (
                      <Pulse>
                        <Text style={{ color: colors.accent, fontSize: 13 }}>Les personnages répondent…</Text>
                      </Pulse>
                    ) : (
                      <Text style={ui.muted} numberOfLines={1}>
                        {last ? last.text : r.premise}
                      </Text>
                    )}
                  </View>
                  <Text style={[ui.muted, { fontSize: 12 }]}>{timeAgo(r.updatedAt, now)}</Text>
                </PressableScale>
              );
            })}
          </View>
        )}

        <View style={{ gap: 10 }}>
          <Text style={s.section}>Bibliothèque</Text>
          {library === null ? (
            <Text style={ui.muted}>Chargement…</Text>
          ) : library.length === 0 ? (
            <Empty emoji="📖" text="Aucune histoire pour l'instant. Crée la première : « Et si Harry avait été réparti à Serpentard ? », « Et si Voldemort avait gagné ? »…">
              <Button icon="plus" label="Créer une histoire" onPress={() => router.push("/story-edit")} />
            </Empty>
          ) : (
            library.map((t, i) => <StoryCard key={t.id} t={t} index={i} />)
          )}
        </View>
      </ScrollView>
    </Shell>
  );
}

const s = StyleSheet.create({
  section: { color: colors.muted, fontSize: 13, fontWeight: "800", textTransform: "uppercase", letterSpacing: 0.6 },
  newBtn: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, backgroundColor: colors.accent },
  card: { gap: 8, padding: 16, borderRadius: 18, backgroundColor: colors.panel, borderWidth: 1, borderColor: colors.line },
  cardTitle: { color: colors.text, fontSize: 17, fontWeight: "800", flex: 1 },
  premise: { color: colors.textSoft, fontSize: 14.5, lineHeight: 20, fontStyle: "italic" },
  badge: { color: colors.muted, fontSize: 12 },
  run: { flexDirection: "row", alignItems: "center", gap: 12, padding: 14, borderRadius: 16, backgroundColor: "#211a10", borderWidth: 1, borderColor: "#4a3a1e" },
});
