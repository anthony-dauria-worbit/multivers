import { router, usePathname } from "expo-router";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, Platform, Pressable, StyleSheet, Text, View, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useClock } from "../lib/clock";
import { unreadCount } from "../lib/format";
import { haptic } from "../lib/haptics";
import { useStore } from "../lib/store";
import { colors } from "../lib/theme";
import { usePop } from "./motion";
import { Icon, type IconName } from "./ui";

const native = Platform.OS !== "web";

const TABS: { path: string; icon: IconName; label: string }[] = [
  { path: "/", icon: "home", label: "Fil" },
  { path: "/characters", icon: "search", label: "Explorer" },
  { path: "/stories", icon: "book", label: "Histoires" },
  { path: "/messages", icon: "mail", label: "Messages" },
  { path: "/me", icon: "user", label: "Profil" },
];

// Masque le bouton « publier » quand on fait défiler vers le bas, le réaffiche en remontant.
export function useHideOnScroll() {
  const [hidden, setHidden] = useState(false);
  const lastY = useRef(0);
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const y = e.nativeEvent.contentOffset.y;
    const dy = y - lastY.current;
    if (Math.abs(dy) > 12) {
      setHidden(dy > 0 && y > 80);
      lastY.current = y;
    }
  };
  return { hidden, onScroll };
}

function Badge({ count }: { count: number }) {
  const pop = usePop(count);
  if (count <= 0) return null;
  return (
    <Animated.View style={[styles.badge, pop]}>
      <Text style={styles.badgeText}>{count > 9 ? "9+" : count}</Text>
    </Animated.View>
  );
}

function TabBar() {
  const insets = useSafeAreaInsets();
  const path = usePathname();
  const now = useClock();
  const unreadAi = useStore((s) => s.data?.state.conversations.reduce((n, c) => n + unreadCount(c, now), 0) ?? 0);
  const unreadPlayers = useStore((s) => s.direct.reduce((n, t) => n + t.unread, 0));
  const unread = unreadAi + unreadPlayers;
  const [width, setWidth] = useState(0);
  const index = Math.max(0, TABS.findIndex((t) => t.path === path));
  const x = useState(() => new Animated.Value(index))[0];

  useEffect(() => {
    Animated.spring(x, { toValue: index, useNativeDriver: native, speed: 18, bounciness: 6 }).start();
  }, [index, x]);

  const tabW = width / TABS.length;
  return (
    <View style={[styles.nav, { paddingBottom: Math.max(insets.bottom, 4) }]} onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}>
      {width > 0 && (
        <Animated.View
          style={[
            styles.indicator,
            { width: tabW - 28, transform: [{ translateX: x.interpolate({ inputRange: [0, TABS.length - 1], outputRange: [14, 14 + tabW * (TABS.length - 1)] }) }] },
          ]}
        />
      )}
      {TABS.map((t, i) => {
        const on = i === index && TABS[i].path === path;
        return (
          <Pressable
            key={t.path}
            style={styles.navItem}
            onPress={() => {
              if (on) return;
              haptic.tap();
              router.replace(t.path as never);
            }}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={t.label}
          >
            <View>
              <Icon name={t.icon} size={23} color={on ? colors.accent : colors.muted} />
              {t.path === "/messages" && <Badge count={unread} />}
            </View>
            <Text style={[styles.navLabel, { color: on ? colors.accent : colors.muted }]}>{t.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function Fab({ hidden }: { hidden: boolean }) {
  const insets = useSafeAreaInsets();
  const v = useState(() => new Animated.Value(0))[0];
  useEffect(() => {
    Animated.spring(v, { toValue: hidden ? 0 : 1, useNativeDriver: native, speed: 14, bounciness: hidden ? 0 : 10 }).start();
  }, [hidden, v]);
  return (
    <Animated.View
      pointerEvents={hidden ? "none" : "auto"}
      style={[
        styles.fabWrap,
        {
          bottom: 78 + insets.bottom,
          opacity: v,
          transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] }) }, { translateY: v.interpolate({ inputRange: [0, 1], outputRange: [40, 0] }) }],
        },
      ]}
    >
      <Pressable
        style={({ pressed }) => [styles.fab, pressed && { transform: [{ scale: 0.92 }] }]}
        onPress={() => {
          haptic.medium();
          router.push("/compose");
        }}
        accessibilityLabel="Publier"
      >
        <Icon name="quill" size={24} color={colors.onAccent} />
      </Pressable>
    </Animated.View>
  );
}

// Écran principal : contenu + barre d'onglets + bouton « publier » optionnel.
export function Shell({ children, fab = false, fabHidden = false }: { children: ReactNode; fab?: boolean; fabHidden?: boolean }) {
  return (
    <View style={styles.root}>
      <View style={{ flex: 1 }}>{children}</View>
      {fab && <Fab hidden={fabHidden} />}
      <TabBar />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  nav: { flexDirection: "row", borderTopWidth: 1, borderTopColor: colors.line, backgroundColor: "rgba(15,13,10,0.97)", paddingTop: 6 },
  indicator: { position: "absolute", top: 0, height: 3, borderBottomLeftRadius: 3, borderBottomRightRadius: 3, backgroundColor: colors.accent },
  navItem: { flex: 1, height: 52, alignItems: "center", justifyContent: "center", gap: 3 },
  navLabel: { fontSize: 11, fontWeight: "600" },
  badge: {
    position: "absolute",
    top: -6,
    right: -12,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: colors.like,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 5,
    borderWidth: 2,
    borderColor: colors.bg,
  },
  badgeText: { color: "#fff", fontSize: 10, fontWeight: "800" },
  fabWrap: { position: "absolute", right: 18, zIndex: 10 },
  fab: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: colors.accent,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: colors.accent,
    shadowOpacity: 0.45,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 5 },
    elevation: 7,
  },
});
