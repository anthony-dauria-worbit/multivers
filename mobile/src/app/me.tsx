import { router } from "expo-router";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import { isPersonaIncomplete } from "../components/PersonaForm";
import { PostCard } from "../components/PostCard";
import { Shell } from "../components/Shell";
import { Avatar, Button, Empty, Icon, TopBar, styles as ui, type IconName } from "../components/ui";
import { confirm, formatCount } from "../lib/format";
import { useStore } from "../lib/store";
import { colors } from "../lib/theme";

function Link({ icon, label, hint, onPress }: { icon: IconName; label: string; hint?: string; onPress: () => void }) {
  return (
    <Pressable style={({ pressed }) => [s.link, pressed && { backgroundColor: colors.panel2 }]} onPress={onPress}>
      <Icon name={icon} size={20} color={colors.accent} />
      <View style={{ flex: 1 }}>
        <Text style={ui.name}>{label}</Text>
        {hint && <Text style={ui.muted}>{hint}</Text>}
      </View>
      <Text style={{ color: colors.muted, fontSize: 18 }}>›</Text>
    </Pressable>
  );
}

export default function Me() {
  const data = useStore((s) => s.data);
  const profile = useStore((s) => s.profiles.find((p) => p.id === s.profileId));
  const account = useStore((s) => s.account);
  const logout = useStore((s) => s.logout);
  const isAdmin = useStore((s) => s.isAdmin);
  if (!data) return <Shell>{null}</Shell>;
  const p = data.state.persona;
  const posts = data.state.posts.filter((x) => x.author.type === "me");
  const facts = data.state.memory.length;

  return (
    <Shell fab>
      <TopBar title={p.name} subtitle={`${posts.length} publications`} />
      <FlatList
        style={ui.screen}
        data={posts}
        keyExtractor={(x) => x.id}
        renderItem={({ item }) => <PostCard post={item} />}
        ListHeaderComponent={
          <View>
            <View style={[s.banner, profile && { backgroundColor: profile.color }]} />
            <View style={s.head}>
              <View style={s.ring}>
                <Avatar info={{ avatar: p.avatar, color: profile?.color ?? colors.me }} size={84} />
              </View>
              <Button variant="ghost" label="Ma persona" onPress={() => profile && router.push({ pathname: "/persona-edit", params: { id: profile.id } })} />
            </View>
            <View style={s.info}>
              <Text style={[ui.name, { fontSize: 21, fontWeight: "800" }]}>{p.name}</Text>
              <Text style={ui.handle}>@{p.handle}</Text>
              {!!p.bio && <Text style={s.bio}>{p.bio}</Text>}
              {!!p.role && <Text style={ui.muted}>🎭 {p.role}</Text>}
              <Text style={[ui.muted, { marginTop: 6 }]}>
                <Text style={{ color: colors.text, fontWeight: "700" }}>{formatCount(p.followers)}</Text> abonnés
              </Text>
            </View>
            {isPersonaIncomplete(profile) && (
              <Pressable style={s.incomplete} onPress={() => profile && router.push({ pathname: "/persona-edit", params: { id: profile.id } })}>
                <Text style={{ color: colors.accent, fontWeight: "700" }}>✍️ Complète ta persona</Text>
                <Text style={ui.muted}>Physique, personnalité, histoire, maison… Les personnages te répondront en fonction.</Text>
              </Pressable>
            )}
            <Link icon="brain" label="Mémoire des personnages" hint={`${facts} souvenir${facts > 1 ? "s" : ""} retenu${facts > 1 ? "s" : ""} automatiquement`} onPress={() => router.push("/memory")} />
            <Link icon="settings" label="Réglages de l'univers" hint="Profil, situation de l'histoire, personnages" onPress={() => router.push("/settings")} />
            {isAdmin && <Link icon="plus" label="Inviter quelqu'un" hint="Lien personnel, à usage unique" onPress={() => router.push("/invites")} />}
            <Link icon="swap" label="Changer de persona" hint={profile ? `Persona actuelle : ${profile.name}` : undefined} onPress={() => router.push("/profiles")} />
            <Link
              icon="user"
              label="Se déconnecter"
              hint={account ? `Compte ${account.email ?? `@${account.username}`}` : undefined}
              onPress={async () => {
                if (!(await confirm("Se déconnecter de ce compte sur cet appareil ?"))) return;
                await logout();
                router.replace("/login");
              }}
            />
            <Text style={s.section}>Mes publications</Text>
          </View>
        }
        ListEmptyComponent={<Empty text="Tu n'as encore rien publié." />}
        contentContainerStyle={{ paddingBottom: 90 }}
      />
    </Shell>
  );
}

const s = StyleSheet.create({
  banner: { height: 110, backgroundColor: colors.me, opacity: 0.9 },
  head: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end", paddingHorizontal: 14, marginTop: -42 },
  ring: { borderWidth: 4, borderColor: colors.bg, borderRadius: 50 },
  info: { padding: 14, gap: 3, borderBottomWidth: 1, borderBottomColor: colors.line },
  bio: { color: colors.text, fontSize: 15, lineHeight: 21, marginVertical: 4 },
  link: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 14, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: colors.line },
  incomplete: { margin: 14, marginBottom: 0, padding: 14, gap: 4, borderRadius: 14, borderWidth: 1, borderColor: colors.accent, backgroundColor: "#2a2216" },
  section: { color: colors.muted, fontSize: 13, fontWeight: "700", padding: 14, paddingBottom: 6, textTransform: "uppercase", letterSpacing: 0.5 },
});
