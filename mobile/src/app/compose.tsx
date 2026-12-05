import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { PostImage } from "../components/media";
import { FadeIn, PressableScale, TypingDots } from "../components/motion";
import { Avatar, Button, Icon, styles as ui } from "../components/ui";
import { api } from "../lib/api";
import { haptic } from "../lib/haptics";
import { shortName } from "../lib/format";
import { pickAndUpload } from "../lib/images";
import { useCharacters, useStore } from "../lib/store";
import { colors } from "../lib/theme";

const MAX = 500;

export default function Compose() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ as?: string }>();
  const chars = useCharacters();
  const persona = useStore((s) => s.data?.state.persona);
  const run = useStore((s) => s.run);
  const [text, setText] = useState("");
  const [actingAs, setActingAs] = useState<string | null>(params.as ?? null);
  const [image, setImage] = useState<string | undefined>();
  const [uploading, setUploading] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const showToast = useStore((s) => s.showToast);

  const addPhoto = async () => {
    haptic.tap();
    try {
      setUploading(true);
      const url = await pickAndUpload();
      if (url) setImage(url);
    } catch (e) {
      showToast((e as Error).message);
    } finally {
      setUploading(false);
    }
  };

  // ✨ L'IA rédige (ou complète) la publication, dans la voix de l'auteur choisi.
  const suggestText = async () => {
    const { profileId, universeId } = useStore.getState();
    if (!profileId) return;
    haptic.medium();
    setSuggesting(true);
    try {
      const { text: t } = await api.suggest(profileId, universeId, { kind: "post", actingAs, draft: text });
      setText(t);
      haptic.success();
    } catch (e) {
      showToast((e as Error).message);
    } finally {
      setSuggesting(false);
    }
  };
  const as = actingAs ? chars.find((c) => c.id === actingAs) : undefined;

  const submit = async () => {
    const t = text.trim();
    if ((!t && !image) || t.length > MAX) return;
    haptic.success();
    const res = await run((p, u) => api.publish(p, u, t, actingAs, image));
    const id = res?.state.posts[0]?.id;
    if (id) router.replace(`/post/${id}`);
  };

  return (
    <View style={[ui.screen, { paddingTop: insets.top }]}>
      <View style={[ui.row, { justifyContent: "space-between", padding: 12 }]}>
        <Pressable onPress={() => router.back()}>
          <Text style={{ color: colors.link, fontWeight: "600", fontSize: 15 }}>Annuler</Text>
        </Pressable>
        <Button label="Publier" disabled={(!text.trim() && !image) || text.length > MAX || uploading || suggesting} onPress={submit} />
      </View>

      <Text style={s.label}>Publier en tant que</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={s.asRow}>
        <PressableScale onPress={() => (haptic.tap(), setActingAs(null))} style={[s.asChip, !actingAs && s.asOn]}>
          <Avatar info={{ avatar: persona?.avatar ?? "🙂", color: colors.me }} size={24} />
          <Text style={s.asText}>Moi</Text>
        </PressableScale>
        {chars.map((c) => (
          <PressableScale key={c.id} onPress={() => (haptic.tap(), setActingAs(c.id))} style={[s.asChip, actingAs === c.id && s.asOn]}>
            <Avatar info={c} size={24} />
            <Text style={s.asText}>{shortName(c)}</Text>
          </PressableScale>
        ))}
      </ScrollView>

      <View style={s.body}>
        <Avatar info={as ? as : { avatar: persona?.avatar ?? "🙂", color: colors.me }} />
        <View style={{ flex: 1 }}>
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder="Quoi de neuf dans le monde des sorciers ?"
          placeholderTextColor={colors.muted}
          multiline
          autoFocus
          style={s.input}
          editable={!suggesting}
        />
        {suggesting && (
          <View style={[ui.row, { gap: 8, paddingVertical: 8 }]}>
            <TypingDots color={colors.accent} />
            <Text style={{ color: colors.accent, fontSize: 13.5 }}>L’IA rédige…</Text>
          </View>
        )}
        {image && (
          <FadeIn from="scale">
            <PostImage uri={image} />
            <Pressable style={s.removeImg} onPress={() => setImage(undefined)} accessibilityLabel="Retirer la photo">
              <Icon name="close" size={16} color="#fff" />
            </Pressable>
          </FadeIn>
        )}
        </View>
      </View>
      <View style={s.tools}>
        <PressableScale style={s.tool} onPress={addPhoto} disabled={uploading}>
          {uploading ? <ActivityIndicator color={colors.accent} size="small" /> : <Icon name="image" size={20} color={colors.accent} />}
          <Text style={s.toolText}>Photo</Text>
        </PressableScale>
        <PressableScale style={s.tool} onPress={suggestText} disabled={suggesting}>
          <Icon name="wand" size={20} color={colors.accent} />
          <Text style={s.toolText}>{text.trim() ? "Améliorer avec l’IA" : "Suggérer avec l’IA"}</Text>
        </PressableScale>
      </View>
      <View style={s.foot}>
        <Text style={[ui.muted, { flex: 1 }]} numberOfLines={2}>
          {as ? `Publié au nom de ${as.name}` : "Astuce : #hashtags et @mentions sont reconnus."}
        </Text>
        <View style={s.meter}>
          <View style={[s.meterFill, { width: `${Math.min(100, (text.length / MAX) * 100)}%`, backgroundColor: text.length > MAX ? colors.danger : text.length > MAX * 0.8 ? colors.accent2 : colors.accent }]} />
        </View>
        <Text style={{ color: text.length > MAX ? colors.danger : colors.muted, fontVariant: ["tabular-nums"], minWidth: 30, textAlign: "right" }}>{MAX - text.length}</Text>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  label: { color: colors.muted, fontSize: 12.5, paddingHorizontal: 14, marginBottom: 6 },
  asRow: { gap: 6, paddingHorizontal: 12, paddingBottom: 10 },
  asChip: { flexDirection: "row", alignItems: "center", gap: 6, paddingLeft: 4, paddingRight: 12, paddingVertical: 4, borderRadius: 999, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.panel },
  asOn: { borderColor: colors.accent, backgroundColor: "#2a2216" },
  asText: { color: colors.text, fontSize: 13.5, fontWeight: "600" },
  body: { flexDirection: "row", gap: 12, padding: 14, flex: 1 },

  input: { flex: 1, minHeight: 120, color: colors.text, fontSize: 19, lineHeight: 26, textAlignVertical: "top", outlineStyle: "none" } as object,
  tools: { flexDirection: "row", gap: 8, paddingHorizontal: 14, paddingVertical: 10, borderTopWidth: 1, borderTopColor: colors.line },
  tool: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, backgroundColor: colors.panel, borderWidth: 1, borderColor: colors.line },
  toolText: { color: colors.text, fontSize: 13.5, fontWeight: "600" },
  removeImg: { position: "absolute", top: 16, right: 8, width: 30, height: 30, borderRadius: 15, backgroundColor: "rgba(0,0,0,0.65)", alignItems: "center", justifyContent: "center" },
  meter: { width: 46, height: 4, borderRadius: 2, backgroundColor: colors.panel2, overflow: "hidden" },
  meterFill: { height: 4, borderRadius: 2 },
  foot: { flexDirection: "row", alignItems: "center", gap: 10, padding: 14, borderTopWidth: 1, borderTopColor: colors.line },
});
