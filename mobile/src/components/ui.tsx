import { router } from "expo-router";
import type { ReactNode } from "react";
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, TextInput, View, type TextInputProps, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";
import type { Author } from "../../../shared/types";
import { useClock } from "../lib/clock";
import { haptic } from "../lib/haptics";
import { imageUri, isImage } from "../lib/images";
import { timeAgo } from "../lib/format";
import { useCharacters, useStore } from "../lib/store";
import { colors } from "../lib/theme";
import { PressableScale } from "./motion";

// ---------- Icônes (tracés simples maison) ----------

const icons = {
  comment: "M4 5h16v11H10l-6 4z",
  repost: "M6 9V7h11l-3-3 M17 7l-3 3 M18 15v2H7l3 3 M7 17l3-3",
  like: "M12 20s-7.5-4.6-7.5-10.2A4.1 4.1 0 0 1 12 7.4a4.1 4.1 0 0 1 7.5 2.4C19.5 15.4 12 20 12 20z",
  views: "M5 20v-6 M10 20V9 M15 20v-9 M20 20V4",
  home: "M3.5 11 12 4l8.5 7 M5.5 9.5V20h4.5v-6h4v6h4.5V9.5",
  search: "M16 16l4.5 4.5 M11 17a6 6 0 1 0 0-12 6 6 0 0 0 0 12z",
  mail: "M3.5 5.5h17v13h-17z M3.5 7l8.5 6 8.5-6",
  user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M4 21c.9-4.4 4.2-6.8 8-6.8s7.1 2.4 8 6.8",
  back: "M20 12H5 M11 6l-6 6 6 6",
  quill: "M20 3.5C11 4 6 9 4 20.5 M20 3.5c-.5 6.5-4.5 10-10.5 10.5 M8 10h4",
  sparkle: "M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z",
  settings:
    "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M12 2.5v3 M12 18.5v3 M2.5 12h3 M18.5 12h3 M5.3 5.3l2.1 2.1 M16.6 16.6l2.1 2.1 M5.3 18.7l2.1-2.1 M16.6 7.4l2.1-2.1",
  send: "M3.5 11.5 20.5 4l-6 16.5-3-6.5z M11.5 14l9-10",
  trash: "M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13 M10 11v6 M14 11v6",
  group: "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z M2.5 20c.7-3.6 3.300-5.6 6.500-5.6s5.8 2 6.5 5.6 M16 4.3a3.5 3.5 0 0 1 0 6.400 M18 14.6c2 .6 3.200 2.400 3.500 5.400",
  brain: "M9 4a3 3 0 0 0-3 3 3 3 0 0 0-2 5 3 3 0 0 0 2 5 3 3 0 0 0 6 1V5a3 3 0 0 0-3-1z M15 4a3 3 0 0 1 3 3 3 3 0 0 1 2 5 3 3 0 0 1-2 5 3 3 0 0 1-6 1",
  plus: "M12 5v14 M5 12h14",
  check: "M5 12.5l4.5 4.5L19 7.5",
  swap: "M7 7h12l-3-3 M17 17H5l3 3",
  image: "M4 5h16v14H4z M4 16l5-5 4 4 3-3 4 4 M15.5 9.5a1.5 1.5 0 1 0 0-.01",
  camera: "M4 8h3l2-3h6l2 3h3v11H4z M12 16.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z",
  wand: "M4 20L15 9 M13 7l4 4 M18 3v3 M16.5 4.5h3 M20 9v2 M19 10h2 M10 3v2 M9 4h2",
  play: "M7 5v14l12-7z",
  pause: "M8 5v14 M16 5v14",
  close: "M6 6l12 12 M18 6L6 18",
  book: "M4 5.5C6.5 4 9.5 4 12 5.5v14c-2.5-1.5-5.5-1.5-8 0z M12 5.5c2.5-1.5 5.5-1.5 8 0v14c-2.5-1.5-5.5-1.5-8 0",
} as const;

export type IconName = keyof typeof icons;

export function Icon({ name, size = 20, color = colors.text, filled = false }: { name: IconName; size?: number; color?: string; filled?: boolean }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill={filled ? color : "none"} stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
      <Path d={icons[name]} />
    </Svg>
  );
}

// ---------- Auteurs ----------

export interface AuthorInfo {
  name: string;
  handle: string;
  avatar: string;
  color: string;
  verified: boolean;
  characterId?: string;
  isMe: boolean;
}

const FAN_EMOJIS = ["🦉", "🐸", "🍫", "🧹", "🕯️", "🪄", "🐈‍⬛", "🍄", "⭐", "🦡", "🦁", "🦅", "🐍", "🧣", "🎩", "🌿"];
const FAN_COLORS = ["#5c4033", "#2f4858", "#33658a", "#55286f", "#7d5a50", "#3a5a40", "#6d597a", "#8a5a44"];
function hash(s: string) {
  let h = 0;
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return Math.abs(h);
}

export function useAuthorInfo(): (a: Author | string) => AuthorInfo {
  const chars = useCharacters();
  const persona = useStore((s) => s.data?.state.persona);
  const meColor = useStore((s) => s.profiles.find((p) => p.id === s.profileId)?.color) ?? colors.me;
  return (a) => {
    const author: Author = typeof a === "string" ? (a === "me" ? { type: "me" } : { type: "character", characterId: a }) : a;
    if (author.type === "me") {
      return { name: persona?.name ?? "Moi", handle: persona?.handle ?? "moi", avatar: persona?.avatar ?? "🙂", color: meColor, verified: false, isMe: true };
    }
    if (author.type === "character") {
      const c = chars.find((x) => x.id === author.characterId);
      if (c) return { name: c.name, handle: c.handle, avatar: c.avatar, color: c.color, verified: !!c.verified, characterId: c.id, isMe: false };
      return { name: "Compte supprimé", handle: "inconnu", avatar: "❔", color: "#444", verified: false, isMe: false };
    }
    return {
      name: author.name,
      handle: author.handle,
      avatar: FAN_EMOJIS[hash(author.handle) % FAN_EMOJIS.length],
      color: FAN_COLORS[hash(author.handle + "c") % FAN_COLORS.length],
      verified: false,
      isMe: false,
    };
  };
}

export function openAuthor(info: AuthorInfo) {
  if (info.characterId) router.push(`/character/${info.characterId}`);
  else if (info.isMe) router.push("/me");
}

export function Avatar({ info, size = 44, onPress }: { info: { avatar: string; color: string }; size?: number; onPress?: () => void }) {
  const body = (
    <View style={[styles.avatar, { width: size, height: size, borderRadius: size / 2, backgroundColor: info.color }]}>
      {isImage(info.avatar) ? (
        <Image source={{ uri: imageUri(info.avatar) }} style={{ width: size, height: size, borderRadius: size / 2 }} />
      ) : (
        <Text style={{ fontSize: size * 0.5 }}>{info.avatar}</Text>
      )}
    </View>
  );
  return onPress ? <Pressable onPress={onPress}>{body}</Pressable> : body;
}

export function Verified({ size = 16 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path fill={colors.accent} d="M12 2l2.6 2.2 3.4-.4.9 3.3 3 1.7-1.3 3.2 1.3 3.2-3 1.7-.9 3.3-3.4-.4L12 22l-2.6-2.2-3.4.4-.9-3.3-3-1.7L3.4 12 2.1 8.8l3-1.7.9-3.3 3.4.4z" />
      <Path d="M8 12.3l2.7 2.7L16.2 9.5" fill="none" stroke="#fff" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

export function NameLine({ info, time, big = false }: { info: AuthorInfo; time?: number; big?: boolean }) {
  const now = useClock();
  return (
    <View style={styles.nameLine}>
      <Text style={[styles.name, big && { fontSize: 20, fontWeight: "800" }]} numberOfLines={1}>
        {info.name}
      </Text>
      {info.verified && <Verified />}
      {info.isMe && <Text style={styles.badgeMe}>vous</Text>}
      {!big && (
        <Text style={styles.handle} numberOfLines={1}>
          @{info.handle}
          {time !== undefined ? ` · ${timeAgo(time, now)}` : ""}
        </Text>
      )}
    </View>
  );
}

// ---------- Texte enrichi : [photo : …], #hashtags, @mentions ----------

export function RichText({ text, size = 15.5 }: { text: string; size?: number }) {
  const chars = useCharacters();
  const parts = text.split(/(\[(?:photo|image|vidéo|video|sondage)\s*:[^\]]+\]|#[\p{L}\p{N}_]+|@[\p{L}\p{N}_.]+)/iu);
  const blocks: ReactNode[] = [];
  let line: ReactNode[] = [];
  const flush = () => {
    if (line.length)
      blocks.push(
        <Text key={`t${blocks.length}`} style={[styles.rich, { fontSize: size, lineHeight: size * 1.42 }]}>
          {line}
        </Text>,
      );
    line = [];
  };
  parts.forEach((part, i) => {
    if (!part) return;
    const media = part.match(/^\[(photo|image|vidéo|video|sondage)\s*:\s*([^\]]+)\]$/iu);
    if (media) {
      flush();
      const kind = media[1].toLowerCase();
      blocks.push(
        <View key={`m${i}`} style={styles.media}>
          <Text style={{ fontSize: 24 }}>{kind === "sondage" ? "📊" : kind.startsWith("vid") ? "🎞️" : "🖼️"}</Text>
          <Text style={styles.mediaText}>{media[2].trim()}</Text>
        </View>,
      );
    } else if (part.startsWith("#")) {
      line.push(
        <Text key={i} style={{ color: colors.link }}>
          {part}
        </Text>,
      );
    } else if (part.startsWith("@")) {
      const handle = part.slice(1).replace(/\.$/, "").toLowerCase();
      const c = chars.find((x) => x.handle.toLowerCase() === handle);
      line.push(
        <Text key={i} style={{ color: colors.link }} onPress={c ? () => router.push(`/character/${c.id}`) : undefined}>
          {part}
        </Text>,
      );
    } else line.push(part);
  });
  flush();
  return <View>{blocks}</View>;
}

// ---------- Mise en page ----------

export function TopBar({ title, subtitle, back = false, right }: { title: ReactNode; subtitle?: ReactNode; back?: boolean; right?: ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.topBar, { paddingTop: insets.top + 8 }]}>
      {back && (
        <IconButton name="back" label="Retour" onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} />
      )}
      <View style={{ flex: 1, minWidth: 0 }}>
        {typeof title === "string" ? (
          <Text style={styles.title} numberOfLines={1}>
            {title}
          </Text>
        ) : (
          title
        )}
        {!!subtitle && (
          <Text style={styles.subtitle} numberOfLines={1}>
            {subtitle}
          </Text>
        )}
      </View>
      {right}
    </View>
  );
}

export function IconButton({ name, onPress, label, color, accent = false, disabled = false }: { name: IconName; onPress: () => void; label: string; color?: string; accent?: boolean; disabled?: boolean }) {
  return (
    <PressableScale
      onPress={() => {
        haptic.tap();
        onPress();
      }}
      disabled={disabled}
      accessibilityLabel={label}
      hitSlop={6}
      scaleTo={0.85}
      style={[styles.iconBtn, accent && { backgroundColor: colors.accent }, disabled && { opacity: 0.4 }]}
    >
      <Icon name={name} color={accent ? colors.onAccent : (color ?? colors.text)} />
    </PressableScale>
  );
}

export function Button({
  label,
  onPress,
  variant = "primary",
  icon,
  disabled = false,
  style,
}: {
  label: string;
  onPress: () => void;
  variant?: "primary" | "ghost" | "danger";
  icon?: IconName;
  disabled?: boolean;
  style?: ViewStyle;
}) {
  const fg = variant === "primary" ? colors.onAccent : variant === "danger" ? colors.danger : colors.text;
  return (
    <PressableScale
      onPress={() => {
        haptic.light();
        onPress();
      }}
      disabled={disabled}
      style={[styles.btn, styles[`btn_${variant}`], disabled && { opacity: 0.5 }, style]}
    >
      {icon && <Icon name={icon} size={16} color={fg} />}
      <Text style={[styles.btnText, { color: fg }]} numberOfLines={1}>
        {label}
      </Text>
    </PressableScale>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <View style={styles.spinnerRow}>
      <ActivityIndicator color={colors.accent} />
      {label && <Text style={styles.muted}>{label}</Text>}
    </View>
  );
}

export function Empty({ emoji, text, children }: { emoji?: string; text: string; children?: ReactNode }) {
  return (
    <View style={styles.empty}>
      {emoji && <Text style={{ fontSize: 46, marginBottom: 8 }}>{emoji}</Text>}
      <Text style={[styles.muted, { textAlign: "center", lineHeight: 21, marginBottom: 14 }]}>{text}</Text>
      {children}
    </View>
  );
}

export function Field({ label, hint, ...props }: TextInputProps & { label: string; hint?: string }) {
  return (
    <View style={{ gap: 4, flex: 1 }}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput placeholderTextColor={colors.muted} {...props} style={[styles.input, props.multiline && { minHeight: 70, textAlignVertical: "top" }, props.style]} />
      {hint && <Text style={styles.fieldHint}>{hint}</Text>}
    </View>
  );
}

export const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  avatar: { alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: "rgba(255,255,255,0.08)", overflow: "hidden" },
  nameLine: { flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 1, overflow: "hidden" },
  name: { color: colors.text, fontWeight: "700", fontSize: 15, flexShrink: 1 },
  handle: { color: colors.muted, fontSize: 14, flexShrink: 1 },
  badgeMe: { fontSize: 11, paddingHorizontal: 6, paddingVertical: 1, borderRadius: 6, backgroundColor: "#2c2860", color: "#c8c3ff", fontWeight: "600", overflow: "hidden" },
  rich: { color: colors.text, marginTop: 2 },
  media: { flexDirection: "row", gap: 10, alignItems: "center", marginVertical: 8, padding: 16, borderRadius: 16, borderWidth: 1, borderColor: colors.line, backgroundColor: "#211a10" },
  mediaText: { color: "#d9ccb4", fontStyle: "italic", fontSize: 14.5, flex: 1 },
  topBar: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, paddingBottom: 10, borderBottomWidth: 1, borderBottomColor: colors.line, backgroundColor: colors.bg },
  title: { color: colors.text, fontWeight: "800", fontSize: 18 },
  subtitle: { color: colors.muted, fontSize: 12.5 },
  iconBtn: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center" },
  btn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: 10, paddingHorizontal: 16, borderRadius: 999 },
  btn_primary: { backgroundColor: colors.accent },
  btn_ghost: { borderWidth: 1, borderColor: colors.line, backgroundColor: colors.panel },
  btn_danger: { borderWidth: 1, borderColor: "#5a1d1f" },
  btnText: { fontWeight: "700", fontSize: 14.5 },
  spinnerRow: { flexDirection: "row", alignItems: "center", gap: 10, padding: 12 },
  muted: { color: colors.muted, fontSize: 13.5 },
  empty: { alignItems: "center", paddingVertical: 48, paddingHorizontal: 28 },
  fieldLabel: { color: colors.muted, fontSize: 13, fontWeight: "600" },
  fieldHint: { color: colors.muted, fontSize: 12 },
  input: { backgroundColor: colors.panel, borderWidth: 1, borderColor: colors.line, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, color: colors.text, fontSize: 15 },
  row: { flexDirection: "row", alignItems: "center" },
  sep: { borderBottomWidth: 1, borderBottomColor: colors.line },
});
