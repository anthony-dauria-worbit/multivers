import { router, useLocalSearchParams } from "expo-router";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { PostCard } from "../../components/PostCard";
import { AvatarPicker } from "../../components/media";
import { Button, Empty, TopBar, Verified, styles as ui } from "../../components/ui";
import { api } from "../../lib/api";
import { formatCount, shortName } from "../../lib/format";
import { isImage } from "../../lib/images";
import { useCharacter, useStore } from "../../lib/store";
import { colors } from "../../lib/theme";

export default function CharacterScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const c = useCharacter(id);
  const data = useStore((s) => s.data);
  const run = useStore((s) => s.run);
  if (!c)
    return (
      <View style={ui.screen}>
        <TopBar title="Profil" back />
        <Empty text="Personnage introuvable." />
      </View>
    );
  const posts = data?.state.posts.filter((p) => p.author.type === "character" && p.author.characterId === c.id) ?? [];
  const memories = data?.state.memory.filter((f) => f.knownBy !== "all" && f.knownBy.includes(c.id)).length ?? 0;
  const feedPending = !!data?.state.feedPending;

  const message = async () => {
    const res = await run((p, u) => api.openConversation(p, u, [c.id]));
    if (res) router.push(`/chat/${res.conversationId}`);
  };

  return (
    <View style={ui.screen}>
      <TopBar title={c.name} subtitle={`${posts.length} publications`} back />
      <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>
        <View style={[s.banner, { backgroundColor: c.color }]} />
        <View style={s.head}>
          <View style={s.avatarRing}>
            <AvatarPicker compact value={c.avatar} color={c.color} size={84} onChange={(avatar) => run((p, u) => api.setCharacterAvatar(p, u, c.id, avatar))} />
          </View>
          <Button variant="ghost" icon="mail" label="Message" onPress={message} />
        </View>
        <View style={s.info}>
          <View style={[ui.row, { gap: 4 }]}>
            <Text style={[ui.name, { fontSize: 21, fontWeight: "800" }]}>{c.name}</Text>
            {c.verified && <Verified size={18} />}
          </View>
          <Text style={ui.handle}>@{c.handle}</Text>
          <Text style={s.bio}>{c.bio}</Text>
          {isImage(c.avatar) && !c.custom && (
            <Pressable onPress={() => run((p, u) => api.setCharacterAvatar(p, u, c.id, ""))}>
              <Text style={{ color: colors.muted, fontSize: 13, marginBottom: 4 }}>↺ Revenir à l’avatar d’origine</Text>
            </Pressable>
          )}
          <Text style={ui.muted}>
            <Text style={{ color: colors.text, fontWeight: "700" }}>{formatCount(c.followers)}</Text> abonnés
            {memories > 0 ? `  ·  🧠 ${memories} souvenir${memories > 1 ? "s" : ""} privé${memories > 1 ? "s" : ""} avec toi` : ""}
          </Text>
        </View>
        <View style={[ui.row, ui.sep, { gap: 8, padding: 12 }]}>
          <Button
            style={{ flex: 1 }}
            icon="sparkle"
            label={feedPending ? "Rédaction…" : `Faire publier ${shortName(c)}`}
            disabled={feedPending}
            onPress={() => run((p, u) => api.feed(p, u, 2, c.id))}
          />
          <Button variant="ghost" icon="quill" label="En son nom" onPress={() => router.push({ pathname: "/compose", params: { as: c.id } })} />
        </View>
        {posts.length === 0 && <Empty text="Aucune publication pour l'instant." />}
        {posts.map((p) => (
          <PostCard key={p.id} post={p} />
        ))}
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  banner: { height: 110, opacity: 0.85 },
  head: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end", paddingHorizontal: 14, marginTop: -42 },
  avatarRing: { borderWidth: 4, borderColor: colors.bg, borderRadius: 50 },
  info: { padding: 14, gap: 4, borderBottomWidth: 1, borderBottomColor: colors.line },
  bio: { color: colors.text, fontSize: 15, lineHeight: 21, marginVertical: 6 },
});
