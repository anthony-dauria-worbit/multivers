import * as Clipboard from "expo-clipboard";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type ScrollViewInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Conversation, Message } from "../../../../shared/types";
import { GroupAvatar } from "../../components/GroupAvatar";
import { FadeIn, PressableScale, TypingDots } from "../../components/motion";
import { Sheet, type SheetItem } from "../../components/Sheet";
import { Avatar, Empty, Icon, IconButton, TopBar, styles as ui, useAuthorInfo } from "../../components/ui";
import { api } from "../../lib/api";
import { useClock } from "../../lib/clock";
import { confirm, unreadCount, shortName } from "../../lib/format";
import { haptic } from "../../lib/haptics";
import { useCharacters, useStore } from "../../lib/store";
import { colors } from "../../lib/theme";

type Scale = "hours" | "day" | "week" | "month" | "auto";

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

// Index du début de la dernière réplique des personnages (pour la régénération et les versions).
function lastTurnStart(messages: Message[]): number {
  let i = messages.length;
  while (i > 0 && messages[i - 1].from !== "me" && messages[i - 1].from !== "narrator") i--;
  return i;
}

// Réponses rapides façon Teams : 3 propositions sous la conversation, envoyées d'un appui.
function useSmartReplies(conv: Conversation | undefined, lastVisible: Message | undefined, busy: boolean) {
  const [state, setState] = useState<{ forId: string; replies: string[] } | null>(null);
  const lastId = lastVisible?.id;
  const eligible = !!conv && !!lastVisible && lastVisible.from !== "me" && !busy;
  useEffect(() => {
    if (!eligible || !lastId || state?.forId === lastId) return;
    const { profileId, universeId } = useStore.getState();
    if (!profileId || !conv) return;
    let cancelled = false;
    // Petit délai : on attend que le personnage ait fini d'écrire avant de proposer.
    const t = setTimeout(() => {
      api
        .smartReplies(profileId, universeId, conv.id)
        .then((r) => !cancelled && setState({ forId: lastId, replies: r.replies }))
        .catch(() => {});
    }, 700);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [eligible, lastId]); // eslint-disable-line react-hooks/exhaustive-deps
  return eligible && state && state.forId === lastId ? state.replies : [];
}

export default function ChatScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const now = useClock();
  const conv = useStore((s) => s.data?.state.conversations.find((c) => c.id === id));
  const memoryCount = useStore(
    (s) => s.data?.state.memory.filter((f) => f.knownBy !== "all" && !!conv && conv.participantIds.every((k) => f.knownBy.includes(k))).length ?? 0,
  );
  const run = useStore((s) => s.run);
  const showToast = useStore((s) => s.showToast);
  const chars = useCharacters();
  const info = useAuthorInfo();
  const [text, setText] = useState("");
  const [editing, setEditing] = useState<Message | null>(null); // message en cours de modification
  const [suggesting, setSuggesting] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [msgMenu, setMsgMenu] = useState<Message | null>(null);
  const scroll = useRef<ScrollViewInstance>(null);

  const visible = conv?.messages.filter((m) => m.createdAt <= now) ?? [];
  const typing = !!conv && (conv.pending || conv.messages.length > visible.length);
  const unread = conv ? unreadCount(conv, now) : 0;
  const nextAuthor = conv?.messages.find((m) => m.createdAt > now)?.from;
  const lastVisible = visible[visible.length - 1];
  const smart = useSmartReplies(conv, lastVisible, typing || suggesting || !!editing);

  // Marque comme lu les messages affichés.
  const convId = conv?.id;
  const lastAt = lastVisible?.createdAt ?? 0;
  useEffect(() => {
    const { profileId, universeId } = useStore.getState();
    if (convId && profileId && unread > 0) void api.markRead(profileId, universeId, convId, lastAt).catch(() => {});
  }, [unread, convId, lastAt]);

  useEffect(() => {
    setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 50);
  }, [visible.length, typing, smart.length]);

  if (!conv)
    return (
      <View style={ui.screen}>
        <TopBar title="Conversation" back />
        <Empty text="Cette conversation n'existe plus." />
      </View>
    );

  const other = chars.find((c) => c.id === conv.participantIds[0]);
  const title = conv.isGroup ? conv.title : (other?.name ?? "Conversation");
  const names = conv.participantIds.map((pid) => (() => { const c = chars.find((x) => x.id === pid); return c ? shortName(c) : undefined; })()).filter(Boolean);
  const turnStart = lastTurnStart(visible);
  const hasTurn = !typing && turnStart < visible.length && visible.length === conv.messages.length;
  const versions = conv.turnVersions?.length ?? 0;

  const send = (t: string) => {
    if (!t.trim()) return;
    haptic.light();
    if (editing) {
      const mid = editing.id;
      void run((p, u) => api.editMessage(p, u, conv.id, mid, t.trim()));
      setEditing(null);
    } else {
      void run((p, u) => api.sendMessage(p, u, conv.id, t.trim()));
    }
    setText("");
  };

  // ✨ L'IA propose ta prochaine réplique (ou améliore ton brouillon) ; tu la modifies avant d'envoyer.
  const suggestReply = async () => {
    const { profileId, universeId } = useStore.getState();
    if (!profileId) return;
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

  const skip = (scale: Scale) => {
    haptic.medium();
    void run((p, u) => api.skipTime(p, u, conv.id, scale));
  };

  const restart = async () => {
    if (!(await confirm(`Recommencer la conversation avec ${title} ? Tous les messages et les souvenirs nés dans ce chat seront effacés : ${conv.isGroup ? "les membres" : names[0]} oubliera tout ce que vous vous êtes dit ici.`))) return;
    const res = await run((p, u) => api.restartConversation(p, u, conv.id));
    if (res) showToast(`Conversation recommencée${res.forgotten ? ` · ${res.forgotten} souvenir${res.forgotten > 1 ? "s" : ""} oublié${res.forgotten > 1 ? "s" : ""}` : ""}`, "success");
  };

  const remove = async () => {
    if (!(await confirm("Supprimer cette conversation ? Les souvenirs déjà retenus par les personnages sont conservés."))) return;
    await run((p, u) => api.deleteConversation(p, u, conv.id));
    router.back();
  };

  // Menu ✨ : génération et outils de conversation.
  const menu: SheetItem[] = [
    { label: text.trim() ? "Améliorer mon brouillon" : "Suggérer une réponse", hint: "L'IA rédige dans ta voix, tu modifies avant d'envoyer", icon: "wand", onPress: suggestReply },
    {
      label: conv.isGroup ? "Laisser discuter" : `Laisser ${names[0] ?? "le personnage"} relancer`,
      hint: "Les personnages écrivent sans attendre ta réponse",
      icon: "sparkle",
      disabled: typing,
      onPress: () => run((p, u) => api.continueChat(p, u, conv.id)),
    },
    {
      label: "Passer le temps",
      hint: "Faire avancer l'histoire : quelques heures, un jour, une semaine…",
      icon: "play",
      disabled: typing,
      submenu: {
        title: "Passer le temps",
        items: [
          { label: "Laisser l'IA décider", hint: "Selon la conversation (rendez-vous prévu, événement attendu…)", icon: "sparkle", onPress: () => skip("auto") },
          { label: "Quelques heures", hint: "Plus tard dans la journée", onPress: () => skip("hours") },
          { label: "Un jour", hint: "Le lendemain", onPress: () => skip("day") },
          { label: "Une semaine", onPress: () => skip("week") },
          { label: "Un mois", onPress: () => skip("month") },
        ],
      },
    },
    {
      label: "Régénérer la dernière réponse",
      hint: "Obtenir une autre version (les précédentes restent accessibles)",
      icon: "swap",
      disabled: !hasTurn,
      onPress: () => run((p, u) => api.regenerate(p, u, conv.id)),
    },
    { label: "Recommencer la conversation", hint: "Efface les messages et les souvenirs de ce chat", icon: "trash", danger: true, onPress: restart },
  ];

  // Appui long sur un message : actions façon Character.AI.
  const messageItems = (m: Message): SheetItem[] => {
    const isLastTurn = visible.indexOf(m) >= turnStart && m.from !== "me" && m.from !== "narrator";
    const items: SheetItem[] = [
      {
        label: "Copier",
        icon: "comment",
        onPress: async () => {
          await Clipboard.setStringAsync(m.text);
          showToast("Message copié", "success");
        },
      },
    ];
    if (m.from === "me")
      items.push({
        label: "Modifier",
        hint: "La conversation repartira de ce message",
        icon: "quill",
        disabled: typing,
        onPress: () => {
          setEditing(m);
          setText(m.text);
        },
      });
    if (isLastTurn && hasTurn) items.push({ label: "Régénérer la réponse", icon: "swap", onPress: () => run((p, u) => api.regenerate(p, u, conv.id)) });
    items.push({
      label: "Supprimer à partir d'ici",
      hint: "Revenir en arrière : ce message et tous les suivants",
      icon: "trash",
      danger: true,
      onPress: async () => {
        if (await confirm("Supprimer ce message et tous ceux qui suivent ?")) void run((p, u) => api.rewind(p, u, conv.id, m.id));
      },
    });
    return items;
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
      <ScrollView ref={scroll} style={{ flex: 1 }} contentContainerStyle={{ padding: 12, paddingBottom: 20 }} keyboardShouldPersistTaps="handled">
        <View style={s.intro}>
          <GroupAvatar ids={conv.participantIds} size={64} />
          <Text style={[ui.name, { fontSize: 18, marginTop: 8 }]}>{title}</Text>
          <Text style={[ui.muted, { textAlign: "center" }]}>
            {conv.isGroup ? `Groupe privé avec ${names.join(", ")}. Appuie sur le titre pour modifier les membres.` : other?.bio}
          </Text>
          {memoryCount > 0 && (
            <Pressable onPress={() => router.push("/memory")}>
              <Text style={s.memory}>
                🧠 {memoryCount} souvenir{memoryCount > 1 ? "s" : ""} privé{memoryCount > 1 ? "s" : ""} partagé{memoryCount > 1 ? "s" : ""}
              </Text>
            </Pressable>
          )}
          <Text style={[ui.muted, { fontSize: 12, marginTop: 6 }]}>Astuce : appui long sur un message pour le copier, le modifier ou le régénérer.</Text>
        </View>

        {visible.map((m, i) => {
          if (m.kind === "timeskip") {
            const [label, ...rest] = m.text.split(" — ");
            return (
              <FadeIn key={m.id} animate={now - m.createdAt < 2500} from="scale" style={s.skip}>
                <Text style={s.skipLabel}>⏳ {label}</Text>
                {rest.length > 0 && <Text style={s.skipText}>{rest.join(" — ")}</Text>}
              </FadeIn>
            );
          }
          const prev = visible[i - 1];
          const next = visible[i + 1];
          const mine = m.from === "me";
          const showTime = !prev || m.createdAt - prev.createdAt > 10 * 60_000;
          const firstOfRun = !prev || prev.from !== m.from || showTime;
          const lastOfRun = !next || next.from !== m.from || next.createdAt - m.createdAt > 10 * 60_000;
          const showAuthor = conv.isGroup && !mine && firstOfRun;
          const a = info(m.from);
          const corners = mine ? { borderTopRightRadius: firstOfRun ? 20 : 6 } : { borderTopLeftRadius: firstOfRun ? 20 : 6 };
          const isEditing = editing?.id === m.id;
          return (
            <FadeIn key={m.id} animate={now - m.createdAt < 2500} from={mine ? "right" : "left"} duration={260}>
              {showTime && <Text style={s.time}>{new Date(m.createdAt).toLocaleString("fr-FR", { weekday: "short", hour: "2-digit", minute: "2-digit" })}</Text>}
              <View style={[ui.row, { alignItems: "flex-end", gap: 6, justifyContent: mine ? "flex-end" : "flex-start", marginTop: firstOfRun ? 6 : 1 }]}>
                {conv.isGroup && !mine && (lastOfRun ? <Avatar info={a} size={28} onPress={() => a.characterId && router.push(`/character/${a.characterId}`)} /> : <View style={{ width: 28 }} />)}
                <View style={{ maxWidth: "78%" }}>
                  {showAuthor && <Text style={[s.author, { color: a.color === "#111111" ? colors.muted : colors.accent2 }]}>{a.name}</Text>}
                  <Pressable
                    onLongPress={() => {
                      haptic.medium();
                      setMsgMenu(m);
                    }}
                    delayLongPress={350}
                    style={({ pressed }) => [s.bubble, mine ? s.me : s.them, corners, pressed && { opacity: 0.8 }, isEditing && { borderWidth: 2, borderColor: colors.text }]}
                  >
                    <Text style={{ color: mine ? colors.onAccent : colors.text, fontSize: 15, lineHeight: 21 }}>{m.text}</Text>
                  </Pressable>
                </View>
              </View>
            </FadeIn>
          );
        })}

        {/* Versions de la dernière réplique : ‹ 2/3 › */}
        {!typing && versions > 1 && (
          <View style={s.versions}>
            <Pressable
              hitSlop={10}
              disabled={(conv.turnIndex ?? 0) <= 0}
              onPress={() => (haptic.tap(), run((p, u) => api.selectVersion(p, u, conv.id, (conv.turnIndex ?? 0) - 1)))}
            >
              <Text style={[s.versionArrow, (conv.turnIndex ?? 0) <= 0 && { opacity: 0.3 }]}>‹</Text>
            </Pressable>
            <Text style={s.versionText}>
              {(conv.turnIndex ?? 0) + 1} / {versions}
            </Text>
            <Pressable
              hitSlop={10}
              disabled={(conv.turnIndex ?? 0) >= versions - 1}
              onPress={() => (haptic.tap(), run((p, u) => api.selectVersion(p, u, conv.id, (conv.turnIndex ?? 0) + 1)))}
            >
              <Text style={[s.versionArrow, (conv.turnIndex ?? 0) >= versions - 1 && { opacity: 0.3 }]}>›</Text>
            </Pressable>
            <Pressable hitSlop={10} onPress={() => (haptic.medium(), run((p, u) => api.regenerate(p, u, conv.id)))} style={{ marginLeft: 8 }}>
              <Icon name="swap" size={16} color={colors.muted} />
            </Pressable>
          </View>
        )}
        {typing && <Typing who={conv.isGroup ? (nextAuthor ? info(nextAuthor) : undefined) : undefined} />}
        {!!conv.error && !conv.pending && <Text style={{ color: colors.danger, marginTop: 8 }}>⚠ {conv.error}</Text>}
      </ScrollView>

      <View style={[s.composer, { paddingBottom: 10 + insets.bottom }]}>
        {/* Réponses rapides façon Teams */}
        {smart.length > 0 && !text && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={s.smartRow} keyboardShouldPersistTaps="handled">
            {smart.map((r, i) => (
              <FadeIn key={r} from="bottom" delay={i * 60}>
                <PressableScale style={s.smart} onPress={() => send(r)}>
                  <Text style={s.smartText} numberOfLines={2}>
                    {r}
                  </Text>
                </PressableScale>
              </FadeIn>
            ))}
          </ScrollView>
        )}
        {editing && (
          <View style={s.editBar}>
            <Icon name="quill" size={14} color={colors.accent} />
            <Text style={[ui.muted, { flex: 1 }]} numberOfLines={1}>
              Modification du message — la conversation repartira de là
            </Text>
            <Pressable onPress={() => (setEditing(null), setText(""))} hitSlop={8}>
              <Text style={{ color: colors.link, fontWeight: "600" }}>Annuler</Text>
            </Pressable>
          </View>
        )}
        <View style={[ui.row, { gap: 8, alignItems: "flex-end" }]}>
          <PressableScale
            onPress={() => (haptic.tap(), setMenuOpen(true))}
            style={[s.magicBtn, suggesting && { opacity: 0.6 }]}
            disabled={suggesting}
            accessibilityLabel="Menu IA : suggérer, passer le temps, recommencer…"
          >
            {suggesting ? <TypingDots color={colors.accent} /> : <Icon name="wand" size={20} color={colors.accent} />}
          </PressableScale>
          <TextInput
            value={text}
            onChangeText={setText}
            onKeyPress={(e) => {
              // Web : Entrée envoie, Maj+Entrée va à la ligne.
              const ne = e.nativeEvent as { key: string; shiftKey?: boolean };
              if (Platform.OS === "web" && ne.key === "Enter" && !ne.shiftKey) {
                (e as unknown as { preventDefault: () => void }).preventDefault();
                send(text);
              }
            }}
            placeholder={suggesting ? "L'IA rédige…" : editing ? "Modifier le message…" : "Écrire un message…"}
            placeholderTextColor={colors.muted}
            style={s.input}
            multiline
            editable={!suggesting}
          />
          <IconButton name={editing ? "check" : "send"} label="Envoyer" accent disabled={!text.trim()} onPress={() => send(text)} />
        </View>
      </View>

      <Sheet visible={menuOpen} title="✨ Intelligence artificielle" items={menu} onClose={() => setMenuOpen(false)} />
      <Sheet visible={!!msgMenu} title="Message" items={msgMenu ? messageItems(msgMenu) : []} onClose={() => setMsgMenu(null)} />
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
  skip: { alignSelf: "center", maxWidth: "88%", marginVertical: 14, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 16, borderWidth: 1, borderColor: colors.line, backgroundColor: "#1a1610", alignItems: "center", gap: 4 },
  skipLabel: { color: colors.accent, fontWeight: "800", fontSize: 13 },
  skipText: { color: colors.textSoft, fontStyle: "italic", fontSize: 13.5, textAlign: "center", lineHeight: 19 },
  versions: { flexDirection: "row", alignItems: "center", gap: 10, marginLeft: 8, marginTop: 4 },
  versionArrow: { color: colors.text, fontSize: 22, fontWeight: "700", paddingHorizontal: 4 },
  versionText: { color: colors.muted, fontSize: 13, fontVariant: ["tabular-nums"] },
  composer: { borderTopWidth: 1, borderTopColor: colors.line, backgroundColor: colors.panel, paddingHorizontal: 12, paddingTop: 8 },
  smartRow: { gap: 8, paddingBottom: 8 },
  smart: { maxWidth: 240, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 18, borderWidth: 1, borderColor: colors.accent, backgroundColor: "#2a2216" },
  smartText: { color: colors.text, fontSize: 14 },
  editBar: { flexDirection: "row", alignItems: "center", gap: 8, paddingBottom: 8 },
  magicBtn: { width: 42, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center", backgroundColor: "#2a2216", borderWidth: 1, borderColor: "#4a3a1e" },
  input: {
    flex: 1,
    maxHeight: 120,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.bg,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 10,
    color: colors.text,
    fontSize: 15,
    outlineStyle: "none",
  } as object,
});
