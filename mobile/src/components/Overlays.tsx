import { router, usePathname } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Animated, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useClock } from "../lib/clock";
import { haptic } from "../lib/haptics";
import { shortName } from "../lib/format";
import { useStore } from "../lib/store";
import { colors } from "../lib/theme";
import { Avatar } from "./ui";

const native = Platform.OS !== "web";

// Glisse depuis le haut ou le bas quand `visible` passe à vrai.
function useSlide(visible: boolean) {
  const v = useState(() => new Animated.Value(0))[0];
  useEffect(() => {
    Animated.spring(v, { toValue: visible ? 1 : 0, useNativeDriver: native, speed: 16, bounciness: visible ? 7 : 0 }).start();
  }, [visible, v]);
  return v;
}

// Message d'information / d'erreur en bas de l'écran.
export function Toast() {
  const toast = useStore((s) => s.toast);
  const [last, setLast] = useState(toast);
  if (toast && toast !== last) setLast(toast);
  const v = useSlide(!!toast);
  if (!last) return null;
  const icon = last.kind === "success" ? "✓" : last.kind === "info" ? "ℹ︎" : "⚠︎";
  const tint = last.kind === "success" ? colors.repost : last.kind === "info" ? colors.accent : colors.danger;
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.toast,
        { borderColor: tint, opacity: v, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [30, 0] }) }, { scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.95, 1] }) }] },
      ]}
    >
      <Text style={{ color: tint, fontWeight: "800" }}>{icon}</Text>
      <Text style={{ color: colors.text, fontSize: 14, flexShrink: 1 }}>{last.msg}</Text>
    </Animated.View>
  );
}

interface Notice {
  key: string;
  href: string;
  title: string;
  text: string;
  avatar: string;
  color: string;
}

// Bannière « nouveau message » quand un personnage écrit pendant que tu es sur un autre écran.
export function MessageNotice() {
  const insets = useSafeAreaInsets();
  const now = useClock();
  const path = usePathname();
  const data = useStore((s) => s.data);
  const direct = useStore((s) => s.direct);
  const profileId = useStore((s) => s.profileId);
  const seen = useRef<Set<string> | null>(null);
  const seenDirect = useRef<Set<string> | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [visible, setVisible] = useState(false);
  const v = useSlide(visible);

  useEffect(() => {
    if (!data) return;
    const arrived = data.state.conversations.flatMap((c) =>
      c.messages.filter((m) => m.from !== "me" && m.createdAt <= now && m.createdAt > c.lastReadAt).map((m) => ({ c, m })),
    );
    // Au premier chargement, on ne notifie pas l'historique.
    if (!seen.current) {
      seen.current = new Set(arrived.map(({ m }) => m.id));
      return;
    }
    const fresh = arrived.filter(({ m, c }) => !seen.current!.has(m.id) && path !== `/chat/${c.id}`);
    arrived.forEach(({ m }) => seen.current!.add(m.id));
    if (!fresh.length) return;
    const { c, m } = fresh[fresh.length - 1];
    const author = data.characters.find((x) => x.id === m.from);
    if (!author) return;
    setNotice({
      key: m.id,
      href: `/chat/${c.id}`,
      title: c.isGroup ? `${shortName(author)} · ${c.title}` : author.name,
      text: m.text,
      avatar: author.avatar,
      color: author.color,
    });
    setVisible(true);
    haptic.light();
  }, [data, now, path]);

  // Messages des autres joueurs.
  useEffect(() => {
    const incoming = direct.filter((t) => t.last && t.unread > 0 && t.last.from !== profileId);
    if (!seenDirect.current) {
      seenDirect.current = new Set(incoming.map((t) => t.last!.id));
      return;
    }
    const fresh = incoming.filter((t) => !seenDirect.current!.has(t.last!.id) && path !== `/dm/${t.id}`);
    incoming.forEach((t) => seenDirect.current!.add(t.last!.id));
    const t = fresh[0];
    const who = t?.members[0];
    if (!t || !who) return;
    setNotice({ key: t.last!.id, href: `/dm/${t.id}`, title: `👤 ${who.name}`, text: t.last!.text, avatar: who.avatar, color: who.color });
    setVisible(true);
    haptic.light();
  }, [direct, path, profileId]);

  useEffect(() => {
    if (!visible) return;
    const t = setTimeout(() => setVisible(false), 4200);
    return () => clearTimeout(t);
  }, [visible, notice?.key]);

  if (!notice) return null;
  return (
    <Animated.View
      pointerEvents={visible ? "auto" : "none"}
      style={[styles.notice, { top: insets.top + 8, opacity: v, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [-90, 0] }) }] }]}
    >
      <Pressable
        style={styles.noticeInner}
        onPress={() => {
          setVisible(false);
          router.push(notice.href as never);
        }}
      >
        <Avatar info={notice} size={38} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={{ color: colors.text, fontWeight: "700", fontSize: 14 }} numberOfLines={1}>
            {notice.title}
          </Text>
          <Text style={{ color: colors.textSoft, fontSize: 13.5 }} numberOfLines={2}>
            {notice.text}
          </Text>
        </View>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  toast: {
    position: "absolute",
    alignSelf: "center",
    bottom: 96,
    maxWidth: "90%",
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: "#211b12",
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 11,
    zIndex: 100,
    shadowColor: "#000",
    shadowOpacity: 0.4,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
  },
  notice: { position: "absolute", left: 10, right: 10, zIndex: 120 },
  noticeInner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 12,
    borderRadius: 18,
    backgroundColor: "rgba(36,30,21,0.97)",
    borderWidth: 1,
    borderColor: colors.line,
    shadowColor: "#000",
    shadowOpacity: 0.5,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 8 },
    elevation: 10,
  },
});
