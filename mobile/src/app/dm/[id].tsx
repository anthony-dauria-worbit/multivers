import * as Clipboard from "expo-clipboard";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type ScrollViewInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { DirectEntry, DirectMessage } from "../../../../shared/types";
import { FadeIn, PressableScale, TypingDots } from "../../components/motion";
import { Sheet, type SheetItem } from "../../components/Sheet";
import { Avatar, Empty, Icon, IconButton, TopBar, styles as ui } from "../../components/ui";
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
  const showToast = useStore((s) => s.showToast);
  const [entry, setEntry] = useState<DirectEntry | null>(null);
  const [messages, setMessages] = useState<DirectMessage[]>([]);
  const [pending, setPending] = useState<Pending[]>([]);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  const [skipping, setSkipping] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [msgMenu, setMsgMenu] = useState<DirectMessage | null>(null);
  const [smart, setSmart] = useState<{ forId: string; replies: string[] } | null>(null);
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

  // Réponses rapides façon Teams quand l'autre joueur vient d'écrire.
  const lastMsg = messages[messages.length - 1];
  const smartFor = lastMsg && lastMsg.from !== profileId && lastMsg.from !== "narrator" ? lastMsg.id : null;
  useEffect(() => {
    if (!smartFor || !profileId || !id || smart?.forId === smartFor) return;
    let cancelled = false;
    const t = setTimeout(() => {
      api
        .directSmartReplies(profileId, universeId, id)
        .then((r) => !cancelled && setSmart({ forId: smartFor, replies: r.replies }))
        .catch(() => {});
    }, 500);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [smartFor]); // eslint-disable-line react-hooks/exhaustive-deps
  const replies = smartFor && smart?.forId === smartFor && !text && !suggesting ? smart.replies : [];

  useEffect(() => {
    const t = setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 60);
    return () => clearTimeout(t);
  }, [all.length, replies.length]);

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
  const openProfile = () => other && !other.deleted && router.push(`/player/${other.id}`);

  // ✨ L'IA rédige ta prochaine réplique (ou améliore ton brouillon) ; tu la modifies avant d'envoyer.
  const suggestReply = async () => {
    if (!profileId || !id) return;
    setSuggesting(true);
    try {
      const r = await api.directSuggest(profileId, universeId, id, text);
      setText(r.text);
      haptic.success();
    } catch (e) {
      showToast((e as Error).message);
    } finally {
      setSuggesting(false);
    }
  };

  // Ellipse temporelle partagée : visible des deux joueurs.
  const skip = async (scale: string) => {
    if (!profileId || !id) return;
    haptic.medium();
    setSkipping(true);
    try {
      const m = await api.directTimeskip(profileId, universeId, id, scale);
      setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]));
      cursor.current = Math.max(cursor.current, m.createdAt);
    } catch (e) {
      showToast((e as Error).message);
    } finally {
      setSkipping(false);
    }
  };

  const menu: SheetItem[] = [
    { label: text.trim() ? "Améliorer mon brouillon" : "Suggérer une réponse", hint: "L'IA rédige dans la voix de ta persona, tu modifies avant d'envoyer", icon: "wand", onPress: suggestReply },
    {
      label: "Passer le temps",
      hint: "Une ellipse que vous verrez tous les deux : quelques heures, un jour…",
      icon: "play",
      disabled: skipping,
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
    ...(other && !other.deleted ? [{ label: `Voir la fiche de ${other.name}`, icon: "user" as const, onPress: openProfile }] : []),
  ];

  const messageItems = (m: DirectMessage): SheetItem[] => [
    {
      label: "Copier",
      icon: "comment",
      onPress: async () => {
        await Clipboard.setStringAsync(m.text);
        showToast("Message copié", "success");
      },
    },
    ...(m.from === profileId
      ? [
          {
            label: "Supprimer pour tout le monde",
            icon: "trash" as const,
            danger: true,
            onPress: async () => {
              if (!profileId || !id || !(await confirm("Supprimer ce message pour vous deux ?"))) return;
              try {
                await api.directDeleteMessage(profileId, universeId, id, m.id);
                setMessages((prev) => prev.filter((x) => x.id !== m.id));
              } catch (e) {
                showToast((e as Error).message);
              }
            },
          },
        ]
      : []),
  ];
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
      <TopBar
        title={other?.name ?? "Conversation"}
        subtitle={subtitle ? `👤 ${subtitle}` : undefined}
        back
        right={
          <View style={[ui.row, { gap: 2 }]}>
            <IconButton name="user" label="Voir la fiche" onPress={openProfile} />
            <IconButton name="trash" label="Supprimer la conversation" onPress={hide} />
          </View>
        }
      />
      <ScrollView ref={scroll} style={{ flex: 1 }} contentContainerStyle={{ padding: 12, paddingBottom: 16 }} keyboardShouldPersistTaps="handled">
        {other && (
          <Pressable style={s.intro} onPress={openProfile}>
            <Avatar info={other} size={64} />
            <Text style={[ui.name, { fontSize: 17 }]}>{other.name}</Text>
            {!!other.description && <Text style={[ui.muted, { textAlign: "center" }]}>{other.description}</Text>}
            <Text style={[ui.muted, { fontSize: 12, textAlign: "center", marginTop: 6 }]}>
              Conversation entre joueurs : c’est une vraie personne qui te répond, pas l’IA.
            </Text>
            <Text style={{ color: colors.link, fontSize: 13, marginTop: 4 }}>Voir sa fiche</Text>
          </Pressable>
        )}
        {entry === null && !error && <Empty text="Chargement…" />}
        {entry !== null && all.length === 0 && <Empty emoji="👋" text={`Dis bonjour à ${other?.name ?? "ce joueur"} !`} />}
        {all.map((m, i) => {
          const mine = m.from === profileId;
          const prev = all[i - 1];
          const showTime = !prev || m.createdAt - prev.createdAt > 15 * 60_000;
          const p = (m as Pending).status;
          if (m.from === "narrator")
            return (
              <FadeIn key={m.id} from="scale">
                <View style={s.skip}>
                  <Text style={s.skipLabel}>⏳ {m.text.split(" — ")[0]}</Text>
                  {m.text.includes(" — ") && <Text style={s.skipText}>{m.text.split(" — ").slice(1).join(" — ")}</Text>}
                </View>
              </FadeIn>
            );
          return (
            <FadeIn key={m.id} from={mine ? "right" : "left"}>
              {showTime && <Text style={s.time}>{stamp(m.createdAt)}</Text>}
              <View style={[ui.row, { gap: 8, alignItems: "flex-end", justifyContent: mine ? "flex-end" : "flex-start" }]}>
                {!mine && other && <Avatar info={other} size={28} />}
                <Pressable
                  disabled={p === "sending"}
                  onPress={() => (p === "failed" ? send(m.text, m as Pending) : undefined)}
                  onLongPress={() => !p && (haptic.medium(), setMsgMenu(m))}
                  delayLongPress={400}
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
        {skipping && (
          <View style={[ui.row, { gap: 8, justifyContent: "center", marginTop: 10 }]}>
            <TypingDots color={colors.accent} />
            <Text style={{ color: colors.accent }}>Le temps passe…</Text>
          </View>
        )}
        {!!error && <Text style={{ color: colors.danger, marginTop: 8, textAlign: "center" }}>⚠ {error}</Text>}
      </ScrollView>

      <View style={[s.composer, { paddingBottom: 10 + insets.bottom }]}>
        {replies.length > 0 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={s.smartRow} keyboardShouldPersistTaps="handled">
            {replies.map((r, i) => (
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
        <View style={[ui.row, { gap: 8, alignItems: "flex-end" }]}>
          <PressableScale
            onPress={() => (haptic.tap(), setMenuOpen(true))}
            style={[s.magicBtn, suggesting && { opacity: 0.6 }]}
            disabled={suggesting}
            accessibilityLabel="Menu IA : suggérer, passer le temps…"
          >
            {suggesting ? <TypingDots color={colors.accent} /> : <Icon name="wand" size={20} color={colors.accent} />}
          </PressableScale>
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
            placeholder={suggesting ? "L'IA rédige…" : other ? `Écrire à ${other.name}…` : "Écrire un message…"}
            placeholderTextColor={colors.muted}
            style={s.input}
            multiline
            maxLength={2000}
            editable={!other?.deleted}
          />
          <IconButton name="send" label="Envoyer" accent disabled={!text.trim() || !!other?.deleted} onPress={() => send(text)} />
        </View>
      </View>

      <Sheet visible={menuOpen} title="✨ Intelligence artificielle" items={menu} onClose={() => setMenuOpen(false)} />
      <Sheet visible={!!msgMenu} title="Message" items={msgMenu ? messageItems(msgMenu) : []} onClose={() => setMsgMenu(null)} />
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
  skip: { alignSelf: "center", maxWidth: "88%", marginVertical: 14, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 16, borderWidth: 1, borderColor: colors.line, backgroundColor: "#1a1610", alignItems: "center", gap: 4 },
  skipLabel: { color: colors.accent, fontWeight: "800", fontSize: 13 },
  skipText: { color: colors.textSoft, fontStyle: "italic", fontSize: 13.5, textAlign: "center", lineHeight: 19 },
  smartRow: { gap: 8, paddingBottom: 8 },
  smart: { maxWidth: 240, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 18, borderWidth: 1, borderColor: colors.accent, backgroundColor: "#2a2216" },
  smartText: { color: colors.text, fontSize: 14 },
  magicBtn: { width: 42, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center", backgroundColor: "#2a2216", borderWidth: 1, borderColor: "#4a3a1e" },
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
