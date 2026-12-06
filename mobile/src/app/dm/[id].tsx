import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type ScrollViewInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { DirectEntry, DirectMessage } from "../../../../shared/types";
import { FadeIn } from "../../components/motion";
import { Avatar, Empty, IconButton, TopBar, styles as ui } from "../../components/ui";
import { api } from "../../lib/api";
import { confirm } from "../../lib/format";
import { haptic } from "../../lib/haptics";
import { useStore } from "../../lib/store";
import { colors } from "../../lib/theme";

const POLL_MS = 2500;

// Heure lisible : « 14:05 », « hier 14:05 », « 3 mars 14:05 ».
function stamp(t: number): string {
  const d = new Date(t);
  const hm = d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  const today = new Date();
  const yesterday = new Date(today.getTime() - 86_400_000);
  if (d.toDateString() === today.toDateString()) return hm;
  if (d.toDateString() === yesterday.toDateString()) return `hier ${hm}`;
  return `${d.toLocaleDateString("fr-FR", { day: "numeric", month: "short" })} ${hm}`;
}

interface Pending extends DirectMessage {
  status: "sending" | "failed";
}

// Message affiché immédiatement, avant la confirmation du serveur.
let tmpSeq = 0;
function draftMessage(from: string, text: string): Pending {
  const now = Date.now();
  return { id: `tmp-${now}-${tmpSeq++}`, from, text, createdAt: now, status: "sending" };
}

// Conversation privée entre deux joueurs (persona à persona), mise à jour toutes les 2,5 s.
export default function DirectChat() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const profileId = useStore((s) => s.profileId);
  const universeId = useStore((s) => s.universeId);
  const me = useStore((s) => s.profiles.find((p) => p.id === s.profileId));
  const showToast = useStore((s) => s.showToast);
  const [entry, setEntry] = useState<DirectEntry | null>(null);
  const [messages, setMessages] = useState<DirectMessage[]>([]);
  const [pending, setPending] = useState<Pending[]>([]);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const scroll = useRef<ScrollViewInstance>(null);
  const cursor = useRef(0); // date du dernier message reçu
  const inFlight = useRef(false);

  // Récupère les nouveaux messages (tous au premier appel) et marque la conversation comme lue.
  const poll = useCallback(async () => {
    if (!profileId || !id || inFlight.current) return;
    inFlight.current = true;
    try {
      const e = await api.directGet(profileId, universeId, id, cursor.current);
      setEntry(e);
      setError(null);
      if (e.messages.length) {
        cursor.current = e.messages[e.messages.length - 1].createdAt;
        setMessages((prev) => {
          const known = new Set(prev.map((m) => m.id));
          return [...prev, ...e.messages.filter((m) => !known.has(m.id))];
        });
        if (e.messages.some((m) => m.from !== profileId)) haptic.light();
      }
      if (e.unread > 0 || e.messages.length) {
        await api.directRead(profileId, universeId, id).catch(() => {});
        useStore.setState((s) => ({ direct: s.direct.map((t) => (t.id === id ? { ...t, unread: 0 } : t)) }));
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      inFlight.current = false;
    }
  }, [profileId, universeId, id]);

  // Interrogation régulière tant que l'écran est affiché et l'app au premier plan.
  useFocusEffect(
    useCallback(() => {
      void poll();
      const t = setInterval(() => {
        if (AppState.currentState === "active") void poll();
      }, POLL_MS);
      const sub = AppState.addEventListener("change", (st) => st === "active" && void poll());
      return () => {
        clearInterval(t);
        sub.remove();
      };
    }, [poll]),
  );

  const all: (DirectMessage | Pending)[] = [...messages, ...pending];
  useEffect(() => {
    const t = setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 60);
    return () => clearTimeout(t);
  }, [all.length]);

  const send = async (body: string, retry?: Pending) => {
    const v = body.trim();
    if (!v || !profileId || !id) return;
    haptic.tap();
    const temp: Pending = retry ? { ...retry, status: "sending" } : draftMessage(profileId, v);
    setPending((p) => (retry ? p.map((x) => (x.id === temp.id ? temp : x)) : [...p, temp]));
    if (!retry) setText("");
    try {
      const m = await api.directSend(profileId, universeId, id, v);
      setPending((p) => p.filter((x) => x.id !== temp.id));
      setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]));
      cursor.current = Math.max(cursor.current, m.createdAt);
    } catch (e) {
      setPending((p) => p.map((x) => (x.id === temp.id ? { ...x, status: "failed" } : x)));
      showToast((e as Error).message);
    }
  };

  const other = entry?.members[0];
  const hide = async () => {
    if (!profileId || !id || !(await confirm(`Supprimer la conversation avec ${other?.name ?? "ce joueur"} de ta liste ? L'autre joueur la garde ; elle réapparaîtra s'il t'écrit.`))) return;
    try {
      await api.directHide(profileId, universeId, id);
      useStore.setState((s) => ({ direct: s.direct.filter((t) => t.id !== id) }));
      if (router.canGoBack()) router.back();
      else router.replace("/messages");
    } catch (e) {
      showToast((e as Error).message);
    }
  };

  const lastMine = [...messages].reverse().find((m) => m.from === profileId);
  const subtitle = other ? [other.extra.house, other.extra.status || other.role].filter(Boolean).join(" · ") || "Joueur" : "";

  return (
    <KeyboardAvoidingView style={ui.screen} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <TopBar title={other?.name ?? "Conversation"} subtitle={subtitle ? `👤 ${subtitle}` : undefined} back right={<IconButton name="trash" label="Supprimer la conversation" onPress={hide} />} />
      <ScrollView ref={scroll} style={{ flex: 1 }} contentContainerStyle={{ padding: 12, paddingBottom: 16 }} keyboardShouldPersistTaps="handled">
        {other && (
          <View style={s.intro}>
            <Avatar info={other} size={64} />
            <Text style={[ui.name, { fontSize: 17 }]}>{other.name}</Text>
            {!!other.description && <Text style={[ui.muted, { textAlign: "center" }]}>{other.description}</Text>}
            <Text style={[ui.muted, { fontSize: 12, textAlign: "center", marginTop: 6 }]}>
              Conversation entre joueurs : c’est une vraie personne qui te répond, pas l’IA.
            </Text>
          </View>
        )}
        {entry === null && !error && <Empty text="Chargement…" />}
        {entry !== null && all.length === 0 && <Empty emoji="👋" text={`Dis bonjour à ${other?.name ?? "ce joueur"} !`} />}
        {all.map((m, i) => {
          const mine = m.from === profileId;
          const prev = all[i - 1];
          const showTime = !prev || m.createdAt - prev.createdAt > 15 * 60_000;
          const p = (m as Pending).status;
          return (
            <FadeIn key={m.id} from={mine ? "right" : "left"}>
              {showTime && <Text style={s.time}>{stamp(m.createdAt)}</Text>}
              <View style={[ui.row, { gap: 8, alignItems: "flex-end", justifyContent: mine ? "flex-end" : "flex-start" }]}>
                {!mine && other && <Avatar info={other} size={28} />}
                <Pressable
                  disabled={p !== "failed"}
                  onPress={() => send(m.text, m as Pending)}
                  style={[s.bubble, mine ? s.me : s.them, { maxWidth: "78%" }, p === "sending" && { opacity: 0.6 }, p === "failed" && { borderWidth: 1, borderColor: colors.danger }]}
                >
                  <Text style={{ color: mine ? colors.onAccent : colors.text, fontSize: 15, lineHeight: 21 }}>{m.text}</Text>
                </Pressable>
              </View>
              {p === "failed" && <Text style={[s.status, { color: colors.danger }]}>Non envoyé · touche pour réessayer</Text>}
              {!p && lastMine?.id === m.id && entry && <Text style={s.status}>{entry.seenAt >= m.createdAt ? "Vu" : "Envoyé"}</Text>}
            </FadeIn>
          );
        })}
        {!!error && <Text style={{ color: colors.danger, marginTop: 8, textAlign: "center" }}>⚠ {error}</Text>}
      </ScrollView>

      <View style={[s.composer, { paddingBottom: 10 + insets.bottom }]}>
        <View style={[ui.row, { gap: 8, alignItems: "flex-end" }]}>
          {me && <Avatar info={me} size={34} />}
          <TextInput
            value={text}
            onChangeText={setText}
            onKeyPress={(e) => {
              const ne = e.nativeEvent as { key: string; shiftKey?: boolean };
              if (Platform.OS === "web" && ne.key === "Enter" && !ne.shiftKey) {
                (e as unknown as { preventDefault: () => void }).preventDefault();
                void send(text);
              }
            }}
            placeholder={other ? `Écrire à ${other.name}…` : "Écrire un message…"}
            placeholderTextColor={colors.muted}
            style={s.input}
            multiline
            maxLength={2000}
            editable={!other?.deleted}
          />
          <IconButton name="send" label="Envoyer" accent disabled={!text.trim() || !!other?.deleted} onPress={() => send(text)} />
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  intro: { alignItems: "center", gap: 4, paddingVertical: 20, paddingHorizontal: 20, marginBottom: 8, borderBottomWidth: 1, borderBottomColor: colors.line },
  time: { textAlign: "center", color: colors.muted, fontSize: 12, marginTop: 14, marginBottom: 6 },
  bubble: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 20, marginVertical: 2 },
  me: { backgroundColor: colors.accent, borderBottomRightRadius: 6 },
  them: { backgroundColor: colors.panel2, borderBottomLeftRadius: 6 },
  status: { color: colors.muted, fontSize: 11.5, textAlign: "right", marginRight: 6, marginTop: 2 },
  composer: { borderTopWidth: 1, borderTopColor: colors.line, backgroundColor: colors.panel, paddingHorizontal: 12, paddingTop: 8 },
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
