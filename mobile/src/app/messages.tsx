import { router } from "expo-router";
import { useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import type { Conversation, DirectThreadSummary } from "../../../shared/types";
import { Shell } from "../components/Shell";
import { GroupAvatar } from "../components/GroupAvatar";
import { FadeIn, TypingDots } from "../components/motion";
import { api } from "../lib/api";
import { haptic } from "../lib/haptics";
import { Avatar, Button, Empty, Icon, TopBar, Verified, styles as ui } from "../components/ui";
import { useClock } from "../lib/clock";
import { confirm, timeAgo, unreadCount, shortName } from "../lib/format";
import { useCharacters, useStore } from "../lib/store";
import { colors } from "../lib/theme";

// Suppression d'une conversation (les souvenirs déjà retenus par les personnages sont conservés).
async function removeConversation(conv: Conversation, title: string) {
  if (!(await confirm(`Supprimer la conversation « ${title} » ? Les messages seront effacés ; les souvenirs déjà retenus par les personnages sont conservés.`))) return;
  haptic.medium();
  await useStore.getState().run((p, u) => api.deleteConversation(p, u, conv.id));
}

function Row({ conv, editing }: { conv: Conversation; editing: boolean }) {
  const now = useClock();
  const chars = useCharacters();
  const visible = conv.messages.filter((m) => m.createdAt <= now);
  const last = visible[visible.length - 1];
  const unread = unreadCount(conv, now);
  const typing = conv.pending || conv.messages.length > visible.length;
  const other = chars.find((c) => c.id === conv.participantIds[0]);
  const title = conv.isGroup ? conv.title : (other?.name ?? "Conversation");
  const lastAuthor = last ? (last.from === "me" ? "Vous" : (() => { const c = chars.find((x) => x.id === last.from); return c ? shortName(c) : ""; })()) : "";

  return (
    <Pressable
      style={({ pressed }) => [s.row, pressed && { backgroundColor: "rgba(255,255,255,0.03)" }]}
      onPress={() => (editing ? removeConversation(conv, title) : router.push(`/chat/${conv.id}`))}
      onLongPress={() => removeConversation(conv, title)}
      delayLongPress={450}
    >
      {editing && (
        <FadeIn from="left">
          <View style={s.trash}>
            <Icon name="trash" size={18} color="#fff" />
          </View>
        </FadeIn>
      )}
      <GroupAvatar ids={conv.participantIds} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={[ui.row, { gap: 4 }]}>
          {conv.isGroup && <Icon name="group" size={15} color={colors.muted} />}
          <Text style={ui.name} numberOfLines={1}>
            {title}
          </Text>
          {!conv.isGroup && other?.verified && <Verified />}
          {last && <Text style={ui.handle}>· {timeAgo(last.createdAt, now)}</Text>}
        </View>
        {typing ? (
          <View style={[ui.row, { gap: 8, marginTop: 6 }]}>
            <TypingDots color={colors.accent} />
            <Text style={[s.preview, { color: colors.accent, marginTop: 0 }]}>en train d’écrire</Text>
          </View>
        ) : (
        <Text style={[s.preview, unread > 0 && { color: colors.text, fontWeight: "600" }]} numberOfLines={1}>
          {last ? `${conv.isGroup || last.from === "me" ? `${lastAuthor} : ` : ""}${last.text}` : conv.isGroup ? `${conv.participantIds.length} membres` : "Nouvelle conversation"}
        </Text>
        )}
      </View>
      {unread > 0 && (
        <View style={s.badge}>
          <Text style={s.badgeText}>{unread}</Text>
        </View>
      )}
    </Pressable>
  );
}

// Conversation avec un autre joueur (persona d'un autre compte).
function PlayerRow({ t }: { t: DirectThreadSummary }) {
  const now = useClock();
  const profileId = useStore((s) => s.profileId);
  const other = t.members[0];
  if (!other) return null;
  const preview = t.last ? `${t.last.from === profileId ? "Vous : " : ""}${t.last.text}` : "Nouvelle conversation";
  return (
    <Pressable style={({ pressed }) => [s.row, pressed && { backgroundColor: "rgba(255,255,255,0.03)" }]} onPress={() => router.push(`/dm/${t.id}`)}>
      <View>
        <Avatar info={other} size={48} />
        <View style={s.player}>
          <Text style={{ fontSize: 10 }}>👤</Text>
        </View>
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={[ui.row, { gap: 4 }]}>
          <Text style={ui.name} numberOfLines={1}>
            {other.name}
          </Text>
          <Text style={s.tag}>joueur</Text>
          {t.last && <Text style={ui.handle}>· {timeAgo(t.last.createdAt, now)}</Text>}
        </View>
        <Text style={[s.preview, t.unread > 0 && { color: colors.text, fontWeight: "600" }]} numberOfLines={1}>
          {preview}
        </Text>
      </View>
      {t.unread > 0 && (
        <View style={s.badge}>
          <Text style={s.badgeText}>{t.unread}</Text>
        </View>
      )}
    </Pressable>
  );
}

type Item = { kind: "ai"; conv: Conversation; at: number } | { kind: "player"; t: DirectThreadSummary; at: number };

export default function Messages() {
  const convs = useStore((s) => s.data?.state.conversations) ?? [];
  const direct = useStore((s) => s.direct);
  const [editing, setEditing] = useState(false);
  const sorted: Item[] = [
    ...convs.map((conv) => ({ kind: "ai" as const, conv, at: conv.updatedAt })),
    ...direct.map((t) => ({ kind: "player" as const, t, at: t.updatedAt })),
  ].sort((a, b) => b.at - a.at);
  return (
    <Shell>
      <TopBar
        title="Messages"
        subtitle={editing ? "Touchez une conversation pour la supprimer" : "Privés et groupes · appui long pour supprimer"}
        right={
          convs.length > 0 ? (
            <Pressable onPress={() => (haptic.tap(), setEditing(!editing))} hitSlop={8} style={{ paddingHorizontal: 8 }}>
              <Text style={{ color: colors.link, fontWeight: "700", fontSize: 15 }}>{editing ? "Terminé" : "Modifier"}</Text>
            </Pressable>
          ) : undefined
        }
      />
      <FlatList
        style={ui.screen}
        data={sorted}
        keyExtractor={(it) => (it.kind === "ai" ? it.conv.id : `p-${it.t.id}`)}
        renderItem={({ item }) => (item.kind === "ai" ? <Row conv={item.conv} editing={editing} /> : <PlayerRow t={item.t} />)}
        ListHeaderComponent={
          <View style={[ui.sep, { gap: 8, padding: 12 }]}>
            <View style={[ui.row, { gap: 8 }]}>
              <Button style={{ flex: 1 }} icon="mail" label="Nouveau message" onPress={() => router.push("/new-chat")} />
              <Button style={{ flex: 1 }} variant="ghost" icon="group" label="Nouveau groupe" onPress={() => router.push({ pathname: "/new-chat", params: { group: "1" } })} />
            </View>
            <Button variant="ghost" icon="user" label="Écrire à un joueur (annuaire)" onPress={() => router.push("/directory")} />
          </View>
        }
        ListEmptyComponent={<Empty emoji="🦉" text="Aucune conversation. Écris à un personnage, ou crée un groupe pour discuter avec plusieurs d'entre eux." />}
      />
    </Shell>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: "row", gap: 12, alignItems: "center", paddingHorizontal: 14, paddingVertical: 11 },
  preview: { color: colors.textSoft, fontSize: 14, marginTop: 2 },
  trash: { width: 32, height: 32, borderRadius: 16, backgroundColor: colors.danger, alignItems: "center", justifyContent: "center" },
  badge: { minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 6, backgroundColor: colors.accent, alignItems: "center", justifyContent: "center" },
  badgeText: { color: colors.onAccent, fontSize: 12, fontWeight: "800" },
  player: { position: "absolute", right: -2, bottom: -2, width: 20, height: 20, borderRadius: 10, backgroundColor: colors.panel, borderWidth: 1, borderColor: colors.line, alignItems: "center", justifyContent: "center" },
  tag: { color: colors.link, fontSize: 11, fontWeight: "700", borderWidth: 1, borderColor: colors.link, borderRadius: 6, paddingHorizontal: 4, overflow: "hidden" },
});
