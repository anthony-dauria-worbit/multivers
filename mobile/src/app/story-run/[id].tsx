import * as Clipboard from "expo-clipboard";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type ScrollViewInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { StoryEntry, StoryTemplate } from "../../../../shared/types";
import { FadeIn, PressableScale, TypingDots } from "../../components/motion";
import { Sheet, type SheetItem } from "../../components/Sheet";
import { Avatar, Empty, Icon, IconButton, TopBar, styles as ui } from "../../components/ui";
import { api } from "../../lib/api";
import { useClock } from "../../lib/clock";
import { confirm } from "../../lib/format";
import { haptic } from "../../lib/haptics";
import { useCharacters, useStore } from "../../lib/store";
import { colors } from "../../lib/theme";

const SERIF = Platform.select({ ios: "Georgia", android: "serif", default: "Georgia, 'Times New Roman', serif" });

// Partie d'une histoire : le joueur narre (ou parle), les personnages répondent.
export default function StoryRun() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const now = useClock();
  const r = useStore((s) => s.data?.state.stories?.find((x) => x.id === id));
  const persona = useStore((s) => s.data?.state.persona);
  const myColor = useStore((s) => s.profiles.find((p) => p.id === s.profileId)?.color) ?? colors.me;
  const run = useStore((s) => s.run);
  const showToast = useStore((s) => s.showToast);
  const chars = useCharacters();
  const [tpl, setTpl] = useState<StoryTemplate | null>(null);
  const [mode, setMode] = useState<"narration" | "dialogue">("narration");
  const [text, setText] = useState("");
  const [suggesting, setSuggesting] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [entryMenu, setEntryMenu] = useState<StoryEntry | null>(null);
  const scroll = useRef<ScrollViewInstance>(null);

  const templateId = r?.templateId;
  useEffect(() => {
    if (templateId) api.getStory(templateId).then(setTpl).catch(() => {});
  }, [templateId]);

  const visible = r?.entries.filter((e) => e.createdAt <= now) ?? [];
  const writing = !!r && (r.pending || r.entries.length > visible.length);
  useEffect(() => {
    setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 60);
  }, [visible.length, writing]);

  if (!r)
    return (
      <View style={ui.screen}>
        <TopBar title="Histoire" back />
        <Empty text="Cette partie n'existe plus." />
      </View>
    );

  const role = r.roleId ? tpl?.roles.find((x) => x.id === r.roleId) : undefined;
  const me = role ? { name: role.name, avatar: role.avatar, color: role.color } : { name: persona?.name ?? "Toi", avatar: persona?.avatar ?? "🙂", color: myColor };
  const shared = tpl?.narration === "shared";

  const send = () => {
    const t = text.trim();
    if (!t || writing) return;
    haptic.light();
    void run((p, u) => api.storyEntry(p, u, r.id, t, mode));
    setText("");
  };

  const suggest = async () => {
    const { profileId, universeId } = useStore.getState();
    if (!profileId) return;
    setSuggesting(true);
    try {
      const { text: t } = await api.storySuggest(profileId, universeId, r.id, mode, text);
      setText(t);
      haptic.success();
    } catch (e) {
      showToast((e as Error).message);
    } finally {
      setSuggesting(false);
    }
  };

  const restart = async () => {
    if (!(await confirm("Recommencer cette partie depuis la scène d'ouverture ? Tout ce qui a été écrit ensuite sera effacé."))) return;
    const keep = r.entries[0]?.from === "narrator" ? r.entries[1] : r.entries[0];
    if (keep) void run((p, u) => api.storyRewind(p, u, r.id, keep.id));
  };

  const abandon = async () => {
    if (!(await confirm("Supprimer définitivement cette partie ?"))) return;
    await run((p, u) => api.deleteRun(p, u, r.id));
    router.back();
  };

  const lastIsAi = visible.length > 0 && visible[visible.length - 1].from !== "me";
  const menu: SheetItem[] = [
    {
      label: mode === "narration" ? "Suggérer la suite du récit" : `Suggérer une réplique de ${me.name}`,
      hint: text.trim() ? "Améliore ton brouillon" : "L'IA propose, tu modifies avant d'envoyer",
      icon: "wand",
      onPress: suggest,
    },
    {
      label: shared ? "Laisser l'IA faire avancer le récit" : "Laisser les personnages poursuivre",
      hint: shared ? "Narration et répliques, jusqu'à ce que ton personnage doive réagir" : "Ils continuent la scène entre eux, puis t'interpellent",
      icon: "sparkle",
      disabled: writing,
      onPress: () => run((p, u) => api.storyContinue(p, u, r.id)),
    },
    { label: "Régénérer la dernière réaction", hint: "Obtenir une autre version", icon: "swap", disabled: writing || !lastIsAi, onPress: () => run((p, u) => api.storyRegenerate(p, u, r.id)) },
    { label: "Recommencer depuis le début", hint: "Revenir à la scène d'ouverture", icon: "back", danger: true, onPress: restart },
    { label: "Supprimer la partie", icon: "trash", danger: true, onPress: abandon },
  ];

  const entryItems = (e: StoryEntry): SheetItem[] => [
    {
      label: "Copier",
      icon: "comment",
      onPress: async () => {
        await Clipboard.setStringAsync(e.text);
        showToast("Passage copié", "success");
      },
    },
    {
      label: "Supprimer à partir d'ici",
      hint: "Revenir en arrière : ce passage et tous les suivants",
      icon: "trash",
      danger: true,
      onPress: async () => {
        if (await confirm("Supprimer ce passage et tous ceux qui suivent ?")) void run((p, u) => api.storyRewind(p, u, r.id, e.id));
      },
    },
  ];

  const renderEntry = (e: StoryEntry) => {
    const fresh = now - e.createdAt < 2500;
    const longPress = () => (haptic.medium(), setEntryMenu(e));
    if (e.from === "narrator")
      return (
        <FadeIn key={e.id} animate={fresh} from="bottom">
          <Pressable onLongPress={longPress} delayLongPress={350}>
            <Text style={s.narration}>{e.text}</Text>
          </Pressable>
        </FadeIn>
      );
    if (e.from === "me" && e.mode === "narration")
      return (
        <FadeIn key={e.id} animate={fresh} from="bottom">
          <Pressable onLongPress={longPress} delayLongPress={350} style={s.myNarration}>
            <Text style={s.myLabel}>📖 Ta narration</Text>
            <Text style={[s.narration, { marginVertical: 0 }]}>{e.text}</Text>
          </Pressable>
        </FadeIn>
      );
    if (e.from === "me")
      return (
        <FadeIn key={e.id} animate={fresh} from="right" style={s.lineRight}>
          <View style={{ maxWidth: "80%", alignItems: "flex-end" }}>
            <Text style={[s.speaker, { color: colors.accent }]}>{me.name}</Text>
            <Pressable onLongPress={longPress} delayLongPress={350} style={[s.bubble, s.mine]}>
              <Text style={{ color: colors.onAccent, fontSize: 15.5, lineHeight: 22 }}>« {e.text} »</Text>
            </Pressable>
          </View>
          <Avatar info={me} size={32} />
        </FadeIn>
      );
    const c = chars.find((x) => x.id === e.from);
    return (
      <FadeIn key={e.id} animate={fresh} from="left" style={s.line}>
        <Avatar info={c ?? { avatar: "❔", color: "#444" }} size={32} onPress={() => c && router.push(`/character/${c.id}`)} />
        <View style={{ maxWidth: "82%" }}>
          <Text style={s.speaker}>
            {c?.name ?? "?"}
            {e.action ? <Text style={s.action}> — {e.action}</Text> : null}
          </Text>
          <Pressable onLongPress={longPress} delayLongPress={350} style={[s.bubble, s.theirs]}>
            <Text style={{ color: colors.text, fontSize: 15.5, lineHeight: 22 }}>« {e.text} »</Text>
          </Pressable>
        </View>
      </FadeIn>
    );
  };

  return (
    <KeyboardAvoidingView style={ui.screen} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <TopBar
        title={r.title}
        subtitle={writing ? "Les personnages répondent…" : `Tu incarnes ${me.name}`}
        back
        right={<IconButton name="book" label="Fiche de l'histoire" onPress={() => router.push(`/story/${r.templateId}`)} />}
      />
      <ScrollView ref={scroll} style={{ flex: 1 }} contentContainerStyle={{ padding: 16, paddingBottom: 24, gap: 6 }} keyboardShouldPersistTaps="handled">
        <View style={s.header}>
          <Text style={s.premise}>{r.premise}</Text>
          <Text style={[ui.muted, { textAlign: "center", fontSize: 12 }]}>
            {shared ? "Narration partagée avec l'IA" : "Tu es le narrateur : écris le récit, les personnages te répondent"} · appui long sur un passage pour le copier ou revenir en arrière
          </Text>
        </View>
        {visible.map(renderEntry)}
        {writing && (
          <View style={[s.line, { alignItems: "center" }]}>
            <TypingDots color={colors.accent} />
            <Text style={ui.muted}>Les personnages réagissent…</Text>
          </View>
        )}
        {!!r.error && !r.pending && <Text style={{ color: colors.danger }}>⚠ {r.error}</Text>}
      </ScrollView>

      <View style={[s.composer, { paddingBottom: 10 + insets.bottom }]}>
        <View style={s.modes}>
          {(
            [
              ["narration", "📖 Narration"],
              ["dialogue", `💬 Réplique de ${me.name.split(" ")[0]}`],
            ] as const
          ).map(([m, label]) => (
            <Pressable key={m} onPress={() => (haptic.tap(), setMode(m))} style={[s.mode, mode === m && s.modeOn]}>
              <Text style={[s.modeText, mode === m && { color: colors.onAccent }]} numberOfLines={1}>
                {label}
              </Text>
            </Pressable>
          ))}
        </View>
        <View style={[ui.row, { gap: 8, alignItems: "flex-end" }]}>
          <PressableScale onPress={() => (haptic.tap(), setMenuOpen(true))} style={s.magicBtn} disabled={suggesting} accessibilityLabel="Menu IA de l'histoire">
            {suggesting ? <TypingDots color={colors.accent} /> : <Icon name="wand" size={20} color={colors.accent} />}
          </PressableScale>
          <TextInput
            value={text}
            onChangeText={setText}
            placeholder={suggesting ? "L'IA écrit…" : mode === "narration" ? "Raconte ce qui se passe…" : `Que dit ${me.name.split(" ")[0]} ?`}
            placeholderTextColor={colors.muted}
            style={[s.input, mode === "narration" && { fontFamily: SERIF }]}
            multiline
            editable={!suggesting}
          />
          <IconButton name="send" label="Envoyer" accent disabled={!text.trim() || writing} onPress={send} />
        </View>
      </View>

      <Sheet visible={menuOpen} title="✨ Histoire" items={menu} onClose={() => setMenuOpen(false)} />
      <Sheet visible={!!entryMenu} title="Passage" items={entryMenu ? entryItems(entryMenu) : []} onClose={() => setEntryMenu(null)} />
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  header: { alignItems: "center", gap: 8, paddingBottom: 14, marginBottom: 6, borderBottomWidth: 1, borderBottomColor: colors.line },
  premise: { color: colors.accent2, fontFamily: SERIF, fontStyle: "italic", fontSize: 18, textAlign: "center", lineHeight: 26 },
  narration: { color: "#e8dcc4", fontFamily: SERIF, fontSize: 16.5, lineHeight: 26, marginVertical: 8 },
  myNarration: { gap: 4, paddingLeft: 12, borderLeftWidth: 3, borderLeftColor: colors.accent, marginVertical: 8 },
  myLabel: { color: colors.accent, fontSize: 11.5, fontWeight: "800", letterSpacing: 0.4 },
  line: { flexDirection: "row", alignItems: "flex-end", gap: 8, marginVertical: 4 },
  lineRight: { flexDirection: "row", alignItems: "flex-end", justifyContent: "flex-end", gap: 8, marginVertical: 4 },
  speaker: { color: colors.accent2, fontSize: 12.5, fontWeight: "800", marginBottom: 3, marginHorizontal: 4 },
  action: { color: colors.muted, fontStyle: "italic", fontWeight: "400" },
  bubble: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 18 },
  theirs: { backgroundColor: colors.panel2, borderBottomLeftRadius: 6 },
  mine: { backgroundColor: colors.accent, borderBottomRightRadius: 6 },
  composer: { borderTopWidth: 1, borderTopColor: colors.line, backgroundColor: colors.panel, paddingHorizontal: 12, paddingTop: 8, gap: 8 },
  modes: { flexDirection: "row", backgroundColor: colors.bg, borderRadius: 999, padding: 3 },
  mode: { flex: 1, paddingVertical: 7, borderRadius: 999, alignItems: "center" },
  modeOn: { backgroundColor: colors.accent },
  modeText: { color: colors.textSoft, fontWeight: "700", fontSize: 13 },
  magicBtn: { width: 42, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center", backgroundColor: "#2a2216", borderWidth: 1, borderColor: "#4a3a1e" },
  input: {
    flex: 1,
    maxHeight: 140,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.bg,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 10,
    color: colors.text,
    fontSize: 15.5,
    outlineStyle: "none",
  } as object,
});
