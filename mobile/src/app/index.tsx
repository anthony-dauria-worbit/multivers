import { router } from "expo-router";
import { FlatList, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import type { Character } from "../../../shared/types";
import { FadeIn, PressableScale, Pulse } from "../components/motion";
import { PostCard, PostSkeleton } from "../components/PostCard";
import { Shell, useHideOnScroll } from "../components/Shell";
import { Avatar, Button, Empty, Icon, IconButton, TopBar, styles as ui } from "../components/ui";
import { api } from "../lib/api";
import { useClock } from "../lib/clock";
import { haptic } from "../lib/haptics";
import { shortName } from "../lib/format";
import { useCharacters, useStore } from "../lib/store";
import { colors } from "../lib/theme";

// Rangée de personnages en haut du fil : les plus actifs récemment d'abord, avec un anneau doré.
function StoriesRow() {
  const now = useClock();
  const chars = useCharacters();
  const posts = useStore((s) => s.data?.state.posts) ?? [];
  const persona = useStore((s) => s.data?.state.persona);
  const lastPost = new Map<string, number>();
  for (const p of posts) if (p.author.type === "character" && !lastPost.has(p.author.characterId)) lastPost.set(p.author.characterId, p.createdAt);
  const sorted = [...chars].sort((a, b) => (lastPost.get(b.id) ?? 0) - (lastPost.get(a.id) ?? 0));
  const active = (c: Character) => now - (lastPost.get(c.id) ?? 0) < 60 * 60_000;

  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={s.stories}>
      <PressableScale style={s.story} onPress={() => router.push("/compose")}>
        <View style={[s.ring, { borderColor: colors.line, borderStyle: "dashed" }]}>
          <Avatar info={{ avatar: persona?.avatar ?? "🙂", color: colors.me }} size={56} />
          <View style={s.plus}>
            <Icon name="plus" size={12} color={colors.onAccent} />
          </View>
        </View>
        <Text style={s.storyName} numberOfLines={1}>
          Publier
        </Text>
      </PressableScale>
      {sorted.map((c, i) => (
        <FadeIn key={c.id} from="right" delay={Math.min(i, 8) * 35}>
          <PressableScale
            style={s.story}
            onPress={() => {
              haptic.tap();
              router.push(`/character/${c.id}`);
            }}
          >
            <View style={[s.ring, active(c) && { borderColor: colors.accent }]}>
              <Avatar info={c} size={56} />
            </View>
            <Text style={[s.storyName, active(c) && { color: colors.text }]} numberOfLines={1}>
              {shortName(c)}
            </Text>
          </PressableScale>
        </FadeIn>
      ))}
    </ScrollView>
  );
}

// Mode auto : l'univers vit tout seul (publications, messages privés, groupes) tant que l'app est ouverte.
function AutoToggle({ on }: { on: boolean }) {
  const run = useStore((s) => s.run);
  const showToast = useStore((s) => s.showToast);
  const toggle = async () => {
    haptic.medium();
    const res = await run((p, u) => api.settings(p, u, { autoplay: !on }));
    if (res) showToast(!on ? "Mode auto activé : l’univers vit tout seul" : "Mode auto désactivé", "info");
  };
  return (
    <PressableScale onPress={toggle} style={[s.auto, on && s.autoOn]} accessibilityLabel={on ? "Désactiver le mode auto" : "Activer le mode auto"}>
      {on ? (
        <Pulse style={s.autoDot}>
          <View style={[s.autoDot, { backgroundColor: colors.repost }]} />
        </Pulse>
      ) : (
        <Icon name="play" size={12} color={colors.muted} />
      )}
      <Text style={[s.autoText, on && { color: colors.repost }]}>Auto</Text>
    </PressableScale>
  );
}

export default function Feed() {
  const data = useStore((s) => s.data);
  const run = useStore((s) => s.run);
  const { hidden, onScroll } = useHideOnScroll();
  if (!data)
    return (
      <Shell>
        <PostSkeleton />
        <PostSkeleton />
      </Shell>
    );
  const { universe, state } = data;
  const loading = !!state.feedPending;
  const generate = (n: number) => {
    haptic.medium();
    void run((p, u) => api.feed(p, u, n));
  };

  return (
    <Shell fab fabHidden={hidden}>
      <TopBar
        title={
          <View style={[ui.row, { gap: 8 }]}>
            <Text style={{ fontSize: 22 }}>{universe.emoji}</Text>
            <View>
              <Text style={ui.title}>{universe.appName}</Text>
              <Text style={ui.subtitle}>{universe.tagline}</Text>
            </View>
          </View>
        }
        right={
          <View style={[ui.row, { gap: 4 }]}>
            <AutoToggle on={!!state.autoplay} />
            <IconButton name="settings" label="Réglages" onPress={() => router.push("/settings")} />
          </View>
        }
      />
      <FlatList
        style={ui.screen}
        data={state.posts}
        keyExtractor={(p) => p.id}
        renderItem={({ item }) => <PostCard post={item} />}
        onScroll={onScroll}
        scrollEventThrottle={32}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={() => generate(3)} tintColor={colors.accent} colors={[colors.accent]} progressBackgroundColor={colors.panel} />}
        ListHeaderComponent={
          <View>
            <StoriesRow />
            <View style={[ui.row, ui.sep, { gap: 8, paddingHorizontal: 12, paddingBottom: 12 }]}>
              <Button style={{ flex: 1 }} icon="sparkle" label={loading ? "Les hiboux arrivent…" : "Quoi de neuf ?"} disabled={loading} onPress={() => generate(3)} />
              <Button variant="ghost" label="×6" disabled={loading} onPress={() => generate(6)} />
            </View>
            {loading && (
              <FadeIn>
                <PostSkeleton />
                <PostSkeleton />
              </FadeIn>
            )}
          </View>
        }
        ListEmptyComponent={
          loading ? undefined : (
            <FadeIn>
              <Empty emoji={universe.emoji} text="Ton fil est vide. Publie quelque chose et regarde les personnages réagir, ou demande-leur ce qu'il y a de neuf.">
                <Button icon="quill" label="Écrire ma première publication" onPress={() => router.push("/compose")} />
              </Empty>
            </FadeIn>
          )
        }
        contentContainerStyle={{ paddingBottom: 100 }}
      />
    </Shell>
  );
}

const s = StyleSheet.create({
  stories: { gap: 12, paddingHorizontal: 12, paddingVertical: 12 },
  story: { alignItems: "center", gap: 5, width: 66 },
  ring: { padding: 2, borderRadius: 34, borderWidth: 2, borderColor: "transparent" },
  plus: { position: "absolute", right: 0, bottom: 0, width: 20, height: 20, borderRadius: 10, backgroundColor: colors.accent, alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: colors.bg },
  auto: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.panel },
  autoOn: { borderColor: colors.repost, backgroundColor: "rgba(63,191,138,0.12)" },
  autoDot: { width: 8, height: 8, borderRadius: 4 },
  autoText: { color: colors.muted, fontSize: 12.5, fontWeight: "700" },
  storyName: { color: colors.muted, fontSize: 11.5, fontWeight: "600", maxWidth: 66 },
});
