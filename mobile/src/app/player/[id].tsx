import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import type { PublicPersona } from "../../../../shared/types";
import { FadeIn } from "../../components/motion";
import { Avatar, Button, Empty, TopBar, styles as ui } from "../../components/ui";
import { api } from "../../lib/api";
import { haptic } from "../../lib/haptics";
import { useStore } from "../../lib/store";
import { colors } from "../../lib/theme";

// Fiche d'une persona de joueur (vraie personne) : identité publique, physique, champs de l'univers.
export default function PlayerScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const profileId = useStore((s) => s.profileId);
  const universeId = useStore((s) => s.universeId);
  const fields = useStore((s) => s.universes.find((u) => u.id === s.universeId)?.personaFields) ?? [];
  const mine = useStore((s) => s.profiles.some((p) => p.id === id));
  const showToast = useStore((s) => s.showToast);
  const [p, setP] = useState<PublicPersona | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);

  useEffect(() => {
    if (!profileId || !id) return;
    api
      .player(profileId, universeId, id)
      .then(setP)
      .catch((e) => setError((e as Error).message));
  }, [profileId, universeId, id]);

  const write = async () => {
    if (!profileId || !p || opening) return;
    haptic.light();
    setOpening(true);
    try {
      const t = await api.directOpen(profileId, universeId, p.id);
      router.push(`/dm/${t.id}`);
    } catch (e) {
      showToast((e as Error).message);
    } finally {
      setOpening(false);
    }
  };

  if (!p)
    return (
      <View style={ui.screen}>
        <TopBar title="Profil" back />
        <Empty text={error ?? "Chargement…"} />
      </View>
    );

  const universeFields = fields.filter((f) => p.extra[f.id]?.trim());
  return (
    <View style={ui.screen}>
      <TopBar title={p.name} subtitle="👤 Persona d’un joueur" back />
      <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>
        <View style={[s.banner, { backgroundColor: p.color }]} />
        <View style={s.head}>
          <View style={s.avatarRing}>
            <Avatar info={p} size={84} />
          </View>
          {!mine && !p.deleted && <Button variant="ghost" icon="mail" label={opening ? "…" : "Message"} onPress={write} />}
        </View>
        <FadeIn style={s.info}>
          <Text style={[ui.name, { fontSize: 21, fontWeight: "800" }]}>{p.name}</Text>
          {!!p.handle && <Text style={ui.handle}>@{p.handle}</Text>}
          {!!(p.extra.status || p.role) && <Text style={{ color: colors.accent, fontWeight: "700", marginTop: 2 }}>{p.extra.status || p.role}</Text>}
          {!!p.description && <Text style={s.bio}>{p.description}</Text>}
          <Text style={[ui.muted, { fontSize: 12.5 }]}>Une vraie personne incarne cette persona : ce n’est pas un personnage de l’IA.</Text>
        </FadeIn>
        <View style={{ padding: 14, gap: 14 }}>
          {(!!p.age || !!p.appearance) && (
            <View style={s.card}>
              <Text style={s.cardTitle}>Physique</Text>
              {!!p.age && <Line label="Âge" value={p.age} />}
              {!!p.appearance && <Text style={s.value}>{p.appearance}</Text>}
            </View>
          )}
          {universeFields.length > 0 && (
            <View style={s.card}>
              <Text style={s.cardTitle}>Dans l’univers</Text>
              {universeFields.map((f) => (
                <Line key={f.id} label={f.label} value={p.extra[f.id]} />
              ))}
            </View>
          )}
          <Text style={[ui.muted, { fontSize: 12, textAlign: "center" }]}>La personnalité et l’histoire restent privées : à toi de les découvrir en discutant.</Text>
        </View>
      </ScrollView>
    </View>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flexDirection: "row", gap: 8 }}>
      <Text style={[ui.muted, { width: 110 }]}>{label}</Text>
      <Text style={[s.value, { flex: 1 }]}>{value}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  banner: { height: 110, opacity: 0.85 },
  head: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end", paddingHorizontal: 14, marginTop: -42 },
  avatarRing: { borderWidth: 4, borderColor: colors.bg, borderRadius: 50 },
  info: { padding: 14, gap: 4, borderBottomWidth: 1, borderBottomColor: colors.line },
  bio: { color: colors.text, fontSize: 15, lineHeight: 21, marginVertical: 6 },
  card: { gap: 10, padding: 14, borderRadius: 18, backgroundColor: colors.panel, borderWidth: 1, borderColor: colors.line },
  cardTitle: { color: colors.text, fontSize: 16, fontWeight: "800" },
  value: { color: colors.textSoft, fontSize: 14.5, lineHeight: 21 },
});
