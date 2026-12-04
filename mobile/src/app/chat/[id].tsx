import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type ScrollViewInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FadeIn, TypingDots } from "../../components/motion";
import { Avatar, Button, Empty, IconButton, TopBar, styles as ui, useAuthorInfo } from "../../components/ui";
import { api } from "../../lib/api";
import { useClock } from "../../lib/clock";
import { confirm, unreadCount } from "../../lib/format";
import { haptic } from "../../lib/haptics";
import { useCharacters, useStore } from "../../lib/store";
import { colors } from "../../lib/theme";
import { GroupAvatar } from "../../components/GroupAvatar";

function Typing({ who }: { who?: { avatar: string; color: string } }) {
  return (
    <FadeIn from="left" style={[ui.row, { gap: 6, alignItems: "flex-end", marginTop: 4 }]}>
      {who && <Avatar info={who} size={28} />}
      <View style={[s.bubble, s.them, { paddingVertical: 14, paddingHorizontal: 16 }]}>
        <TypingDots />
      </View>
    </FadeIn>
  );
}

export default function ChatScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const now = useClock();
  const conv = useStore((s) => s.data?.state.conversations.find((c) => c.id === id));
  const memoryCount = useStore((s) => s.data?.state.memory.filter((f) => f.knownBy !== "all" && !!conv && conv.participantIds.every((k) => f.knownBy.includes(k))).length ?? 0);
  const run = useStore((s) => s.run);
  const chars = useCharacters();
  const info = useAuthorInfo();
  const [text, setText] = useState("");
  const [suggesting, setSuggesting] = useState(false);
  const showToast = useStore((s) => s.showToast);
  const scroll = useRef<ScrollViewInstance>(null);

  const visible = conv?.messages.filter((m) => m.createdAt <= now) ?? [];
  const typing = !!conv && (conv.pending || conv.messages.length > visible.length);
  const unread = conv ? unreadCount(conv, now) : 0;
  const nextAuthor = conv?.messages.find((m) => m.createdAt > now)?.from;

  // Marque comme lu les messages affichés.
  const convId = conv?.id;
  const lastAt = visible.length ? visible[visible.length - 1].createdAt : 0;
  useEffect(() => {
    const { profileId, universeId } = useStore.getState();
    if (convId && profileId && unread > 0) void api.markRead(profileId, universeId, convId, lastAt).catch(() => {});
  }, [unread, convId, lastAt]);

  useEffect(() => {
    setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 50);
  }, [visible.length, typing]);

  if (!conv)
    return (
      <View style={ui.screen}>
        <TopBar title="Conversation" back />
        <Empty text="Cette conversation n'existe plus." />
      </View>
    );

  const other = chars.find((c) => c.id === conv.participantIds[0]);
  const title = conv.isGroup ? conv.title : (other?.name ?? "Conversation");
  const names = conv.participantIds.map((pid) => chars.find((c) => c.id === pid)?.name.split(" ")[0]).filter(Boolean);

  const submit = () => {
    const t = text.trim();
    if (!t) return;
    haptic.light();
    void run((p, u) => api.sendMessage(p, u, conv.id, t));
    setText("");
  };

  // ✨ L'IA propose ta prochaine réplique (ou améliore ton brouillon) ; tu peux la modifier avant d'envoyer.
  const suggestReply = async () => {
    const { profileId, universeId } = useStore.getState();
    if (!profileId) return;
    haptic.medium();
    setSuggesting(true);
    try {
      const { text: t } = await api.suggest(profileId, universeId, { kind: "message", conversationId: conv.id, draft: text });
      setText(t);
      haptic.success();
    } catch (e) {
      showToast((e as Error).message);
    } finally {
      setSuggesting(false);
    }
  };

  const remove = async () => {
    if (!(await confirm("Supprimer cette conversation ? Les souvenirs déjà retenus par les personnages sont conservés."))) return;
    await run((p, u) => api.deleteConversation(p, u, conv.id));
    router.back();
  };

  return (
    <KeyboardAvoidingView style={ui.screen} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <TopBar
        title={
          <Pressable onPress={() => (conv.isGroup ? router.push({ pathname: "/new-chat", params: { conv: conv.id } }) : other && router.push(`/character/${other.id}`))}>
            <Text style={ui.title} numberOfLines={1}>
              {title}
            </Text>
          </Pressable>
        }
        subtitle={typing ? "en train d'écrire…" : conv.isGroup ? `Vous, ${names.join(", ")}` : `@${other?.handle ?? ""}`}
        back
        right={<IconButton name="trash" label="Supprimer" onPress={remove} />}
      />
      <ScrollView ref={scroll} style={{ flex: 1 }} contentContainerStyle={{ padding: 12, paddingBottom: 20 }}>
        <View style={s.intro}>
          <GroupAvatar ids={conv.participantIds} size={64} />
          <Text style={[ui.name, { fontSize: 18, marginTop: 8 }]}>{title}</Text>
          <Text style={[ui.muted, { textAlign: "center" }]}>
            {conv.isGroup ? `Groupe privé avec ${names.join(", ")}. Appuie sur le titre pour modifier les membres.` : other?.bio}
          </Text>
          {memoryCount > 0 && (
            <Pressable onPress={() => router.push("/memory")}>
              <Text style={s.memory}>🧠 {memoryCount} souvenir{memoryCount > 1 ? "s" : ""} privé{memoryCount > 1 ? "s" : ""} partagé{memoryCount > 1 ? "s" : ""}</Text>
            </Pressable>
          )}
        </View>

        {visible.map((m, i) => {
          const prev = visible[i - 1];
          const next = visible[i + 1];
          const mine = m.from === "me";
          const showTime = !prev || m.createdAt - prev.createdAt > 10 * 60_000;
          const firstOfRun = !prev || prev.from !== m.from || showTime;
          const lastOfRun = !next || next.from !== m.from || next.createdAt - m.createdAt > 10 * 60_000;
          const showAuthor = conv.isGroup && !mine && firstOfRun;
          const a = info(m.from);
          // Coins arrondis « groupés » comme dans les messageries : la queue seulement sur la dernière bulle.
          const corners = mine
            ? { borderTopRightRadius: firstOfRun ? 20 : 6, borderBottomRightRadius: lastOfRun ? 6 : 6 }
            : { borderTopLeftRadius: firstOfRun ? 20 : 6, borderBottomLeftRadius: lastOfRun ? 6 : 6 };
          return (
            <FadeIn key={m.id} animate={now - m.createdAt < 2500} from={mine ? "right" : "left"} duration={260}>
              {showTime && (
                <Text style={s.time}>{new Date(m.createdAt).toLocaleString("fr-FR", { weekday: "short", hour: "2-digit", minute: "2-digit" })}</Text>
              )}
              <View style={[ui.row, { alignItems: "flex-end", gap: 6, justifyContent: mine ? "flex-end" : "flex-start", marginTop: firstOfRun ? 6 : 1 }]}>
                {conv.isGroup && !mine && (lastOfRun ? <Avatar info={a} size={28} onPress={() => a.characterId && router.push(`/character/${a.characterId}`)} /> : <View style={{ width: 28 }} />)}
                <View style={{ maxWidth: "78%" }}>
                  {showAuthor && <Text style={[s.author, { color: a.color === "#111111" ? colors.muted : colors.accent2 }]}>{a.name}</Text>}
                  <View style={[s.bubble, mine ? s.me : s.them, corners]}>
                    <Text style={{ color: mine ? colors.onAccent : colors.text, fontSize: 15, lineHeight: 21 }}>{m.text}</Text>
                  </View>
                </View>
              </View>
            </FadeIn>
          );
        })}
        {typing && <Typing who={conv.isGroup ? (nextAuthor ? info(nextAuthor) : undefined) : undefined} />}
        {!!conv.error && !conv.pending && <Text style={{ color: colors.danger, marginTop: 8 }}>⚠ {conv.error}</Text>}
      </ScrollView>

      <View style={[s.composer, { paddingBottom: 10 + insets.bottom }]}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 8, paddingBottom: 8 }} keyboardShouldPersistTaps="handled">
          <Button
            variant="ghost"
            icon="wand"
            label={suggesting ? "L’IA rédige…" : text.trim() ? "Améliorer" : "Suggérer une réponse"}
            disabled={suggesting}
            onPress={suggestReply}
            style={{ paddingVertical: 6 }}
          />
          {!typing && (
            <Button
              variant="ghost"
              icon="sparkle"
              label={conv.isGroup ? "Laisser discuter" : `Laisser ${names[0] ?? "le personnage"} relancer`}
              onPress={() => run((p, u) => api.continueChat(p, u, conv.id))}
              style={{ paddingVertical: 6 }}
            />
          )}
        </ScrollView>
        <View style={[ui.row, { gap: 8, alignItems: "flex-end" }]}>
          <TextInput
            value={text}
            onChangeText={setText}
            onKeyPress={(e) => {
              // Web : Entrée envoie, Maj+Entrée va à la ligne.
              const ne = e.nativeEvent as { key: string; shiftKey?: boolean };
              if (Platform.OS === "web" && ne.key === "Enter" && !ne.shiftKey) {
                (e as unknown as { preventDefault: () => void }).preventDefault();
                submit();
              }
            }}
            placeholder="Écrire un message…"
            placeholderTextColor={colors.muted}
            style={s.input}
            multiline
          />
          <IconButton name="send" label="Envoyer" accent disabled={!text.trim()} onPress={submit} />
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  intro: { alignItems: "center", gap: 4, paddingVertical: 20, paddingHorizontal: 20, marginBottom: 8, borderBottomWidth: 1, borderBottomColor: colors.line },
  memory: { color: colors.link, fontSize: 13, marginTop: 8 },
  time: { textAlign: "center", color: colors.muted, fontSize: 12, marginTop: 14, marginBottom: 6 },
  author: { fontSize: 12, fontWeight: "700", marginLeft: 12, marginBottom: 2, marginTop: 6 },
  bubble: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 20, marginVertical: 2 },
  me: { backgroundColor: colors.accent, borderBottomRightRadius: 6 },
  them: { backgroundColor: colors.panel2, borderBottomLeftRadius: 6, alignSelf: "flex-start" },
  composer: { borderTopWidth: 1, borderTopColor: colors.line, backgroundColor: colors.panel, paddingHorizontal: 12, paddingTop: 8 },
  input: { flex: 1, maxHeight: 120, borderRadius: 22, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.bg, paddingHorizontal: 16, paddingTop: 10, paddingBottom: 10, color: colors.text, fontSize: 15, outlineStyle: "none" } as object,
});
