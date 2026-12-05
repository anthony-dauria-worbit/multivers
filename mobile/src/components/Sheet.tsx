import { useEffect, useState } from "react";
import { Animated, Modal, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { haptic } from "../lib/haptics";
import { colors } from "../lib/theme";
import { Icon, type IconName } from "./ui";

const native = Platform.OS !== "web";

export interface SheetItem {
  label: string;
  hint?: string;
  icon?: IconName;
  danger?: boolean;
  disabled?: boolean;
  onPress?: () => void;
  submenu?: { title: string; items: SheetItem[] }; // ouvre un sous-menu
}

// Menu qui glisse depuis le bas de l'écran, avec sous-menus.
export function Sheet({ visible, title, items, onClose }: { visible: boolean; title?: string; items: SheetItem[]; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const [v] = useState(() => new Animated.Value(0));
  const [sub, setSub] = useState<{ title: string; items: SheetItem[] } | null>(null);
  const [mounted, setMounted] = useState(visible);

  if (visible && !mounted) setMounted(true);
  useEffect(() => {
    Animated.spring(v, { toValue: visible ? 1 : 0, useNativeDriver: native, speed: 18, bounciness: visible ? 4 : 0 }).start(({ finished }) => {
      if (finished && !visible) {
        setMounted(false);
        setSub(null);
      }
    });
  }, [visible, v]);

  if (!mounted) return null;
  const list = sub?.items ?? items;
  const heading = sub?.title ?? title;

  return (
    <Modal transparent visible animationType="none" onRequestClose={onClose}>
      <Animated.View style={[StyleSheet.absoluteFill, s.backdrop, { opacity: v }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Fermer" />
      </Animated.View>
      <View style={s.wrap} pointerEvents="box-none">
        <Animated.View
          style={[s.sheet, { paddingBottom: insets.bottom + 12, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [400, 0] }) }] }]}
        >
          <View style={s.grabber} />
          {(heading || sub) && (
            <View style={s.head}>
              {sub && (
                <Pressable onPress={() => (haptic.tap(), setSub(null))} hitSlop={10}>
                  <Icon name="back" size={20} color={colors.muted} />
                </Pressable>
              )}
              <Text style={s.title} numberOfLines={1}>
                {heading}
              </Text>
            </View>
          )}
          {list.map((it) => (
            <Pressable
              key={it.label}
              disabled={it.disabled}
              onPress={() => {
                haptic.tap();
                if (it.submenu) return setSub(it.submenu);
                onClose();
                setTimeout(() => it.onPress?.(), 180); // laisse le menu se fermer
              }}
              style={({ pressed }) => [s.item, pressed && { backgroundColor: colors.panel2 }, it.disabled && { opacity: 0.4 }]}
            >
              {it.icon && <Icon name={it.icon} size={20} color={it.danger ? colors.danger : colors.accent} />}
              <View style={{ flex: 1 }}>
                <Text style={[s.label, it.danger && { color: colors.danger }]}>{it.label}</Text>
                {it.hint && <Text style={s.hint}>{it.hint}</Text>}
              </View>
              {it.submenu && <Text style={{ color: colors.muted, fontSize: 18 }}>›</Text>}
            </Pressable>
          ))}
        </Animated.View>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  backdrop: { backgroundColor: "rgba(0,0,0,0.55)" },
  wrap: { flex: 1, justifyContent: "flex-end", alignItems: "center" },
  sheet: {
    width: "100%",
    maxWidth: 520,
    backgroundColor: colors.panel,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderWidth: 1,
    borderColor: colors.line,
    paddingTop: 8,
    paddingHorizontal: 8,
  },
  grabber: { alignSelf: "center", width: 40, height: 5, borderRadius: 3, backgroundColor: colors.line, marginBottom: 6 },
  head: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, paddingVertical: 8 },
  title: { color: colors.text, fontWeight: "800", fontSize: 16, flex: 1 },
  item: { flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: 12, paddingVertical: 13, borderRadius: 14 },
  label: { color: colors.text, fontSize: 15.5, fontWeight: "600" },
  hint: { color: colors.muted, fontSize: 12.5, marginTop: 2 },
});
