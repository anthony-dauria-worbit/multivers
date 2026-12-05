import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import type { StoryTemplate } from "../../../../shared/types";
import { Cast } from "../../components/Cast";
import { FadeIn } from "../../components/motion";
import { Avatar, Button, Empty, IconButton, TopBar, styles as ui } from "../../components/ui";
import { api } from "../../lib/api";
import { haptic } from "../../lib/haptics";
import { useCharacters, useStore } from "../../lib/store";
import { colors } from "../../lib/theme";

// Fiche d'une histoire : prémisse, casting, choix du rôle, puis « Commencer ».
export default function StoryDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const account = useStore((s) => s.account);
  const persona = useStore((s) => s.data?.state.persona);
  const myColor = useStore((s) => s.profiles.find((p) => p.id === s.profileId)?.color) ?? colors.me;
  const runs = useStore((s) => s.data?.state.stories)?.filter((r) => r.templateId === id) ?? [];
  const run = useStore((s) => s.run);
  const showToast = useStore((s) => s.showToast);
  const chars = useCharacters();
  const [t, setT] = useState<StoryTemplate | null>(null);
  const [roleId, setRoleId] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    api
      .getStory(id)
      .then((x) => {
        setT(x);
        setRoleId(x.roles[0]?.id ?? null);
      })
      .catch((e) => showToast((e as Error).message));
  }, [id, showToast]);

  if (!t)
    return (
      <View style={ui.screen}>
        <TopBar title="Histoire" back />
        <Empty text="Chargement…" />
      </View>
    );

  const mine = t.authorAccountId === account?.id;
  const start = async () => {
    setStarting(true);
    haptic.success();
    const res = await run((p, u) => api.startStory(p, u, t.id, roleId));
    setStarting(false);
    if (res) router.replace(`/story-run/${res.runId}`);
  };

  return (
    <View style={ui.screen}>
      <TopBar title={t.title} subtitle={mine ? "Ton histoire" : `Par ${t.authorName}`} back right={mine ? <IconButton name="quill" label="Modifier" onPress={() => router.push({ pathname: "/story-edit", params: { id: t.id } })} /> : undefined} />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 18, paddingBottom: 60 }}>
        <FadeIn style={s.hero}>
          <Text style={s.premise}>{t.premise}</Text>
          <Text style={ui.muted}>
            {t.narration === "user" ? "📖 Tu narres tout · l'IA fait parler les personnages" : "🤝 Narration partagée avec l'IA"} · {t.plays} partie{t.plays > 1 ? "s" : ""}
          </Text>
        </FadeIn>
        {!!t.divergence && (
          <View style={{ gap: 6 }}>
            <Text style={s.h}>Ce qui change</Text>
            <Text style={s.p}>{t.divergence}</Text>
          </View>
        )}
        {!!t.setting && (
          <View style={{ gap: 6 }}>
            <Text style={s.h}>Époque</Text>
            <Text style={s.p}>{t.setting}</Text>
          </View>
        )}
        <View style={{ gap: 10 }}>
          <Text style={s.h}>Personnages</Text>
          <Cast ids={t.castIds} size={40} />
          <Text style={ui.muted}>{t.castIds.map((cid) => chars.find((c) => c.id === cid)?.name).filter(Boolean).join(", ")}</Text>
        </View>

        <View style={{ gap: 10 }}>
          <Text style={s.h}>Qui incarnes-tu ?</Text>
          {t.roles.map((r) => (
            <Pressable key={r.id} onPress={() => (haptic.tap(), setRoleId(r.id))} style={[s.role, roleId === r.id && s.roleOn]}>
              <Avatar info={r} size={44} />
              <View style={{ flex: 1 }}>
                <Text style={[ui.name, roleId === r.id && { color: colors.accent }]}>{r.name}</Text>
                <Text style={ui.muted} numberOfLines={3}>
                  {r.description}
                </Text>
              </View>
            </Pressable>
          ))}
          <Pressable onPress={() => (haptic.tap(), setRoleId(null))} style={[s.role, roleId === null && s.roleOn]}>
            <Avatar info={{ avatar: persona?.avatar ?? "🙂", color: myColor }} size={44} />
            <View style={{ flex: 1 }}>
              <Text style={[ui.name, roleId === null && { color: colors.accent }]}>Ma persona : {persona?.name}</Text>
              <Text style={ui.muted}>Joue avec ta propre persona (sa description et ses détails seront utilisés).</Text>
            </View>
          </Pressable>
        </View>

        <Button label={starting ? "Ouverture du livre…" : runs.length ? "Commencer une nouvelle partie" : "Commencer l'histoire"} icon="book" disabled={starting} onPress={start} />
        {runs.map((r) => (
          <Button key={r.id} variant="ghost" label={`Reprendre ma partie (${r.entries.length} passages)`} onPress={() => router.push(`/story-run/${r.id}`)} />
        ))}
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  hero: { gap: 10, padding: 18, borderRadius: 20, backgroundColor: "#211a10", borderWidth: 1, borderColor: "#4a3a1e" },
  premise: { color: colors.text, fontSize: 20, lineHeight: 28, fontStyle: "italic", fontWeight: "600" },
  h: { color: colors.muted, fontSize: 13, fontWeight: "800", textTransform: "uppercase", letterSpacing: 0.6 },
  p: { color: colors.textSoft, fontSize: 15, lineHeight: 22 },
  role: { flexDirection: "row", gap: 12, alignItems: "center", padding: 12, borderRadius: 16, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.panel },
  roleOn: { borderColor: colors.accent, backgroundColor: "#2a2216" },
});
