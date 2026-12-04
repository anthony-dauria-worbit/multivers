import { useState } from "react";
import { ActivityIndicator, Animated, Image, Pressable, StyleSheet, Text, View } from "react-native";
import { haptic } from "../lib/haptics";
import { imageUri, isImage, pickAndUpload } from "../lib/images";
import { useStore } from "../lib/store";
import { colors } from "../lib/theme";
import { usePop } from "./motion";
import { Avatar, Icon } from "./ui";

// Avatar modifiable : un appui ouvre la galerie ; « Emoji » revient à un emoji.
export function AvatarPicker({
  value,
  color,
  size = 96,
  onChange,
  onReset,
  resetLabel = "Emoji",
  compact = false,
}: {
  value: string;
  color: string;
  size?: number;
  onChange: (avatar: string) => void;
  onReset?: () => void;
  resetLabel?: string;
  compact?: boolean;
}) {
  const showToast = useStore((s) => s.showToast);
  const [busy, setBusy] = useState(false);
  const pop = usePop(value);

  const pick = async () => {
    haptic.tap();
    try {
      setBusy(true);
      const url = await pickAndUpload({ square: true });
      if (url) {
        onChange(url);
        haptic.success();
      }
    } catch (e) {
      showToast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={{ alignItems: "center", gap: 8 }}>
      <Pressable onPress={pick} accessibilityLabel="Changer la photo">
        <Animated.View style={pop}>
          <Avatar info={{ avatar: value, color }} size={size} />
        </Animated.View>
        <View style={[styles.cam, { right: size * 0.02, bottom: size * 0.02 }]}>
          {busy ? <ActivityIndicator size="small" color={colors.onAccent} /> : <Icon name="camera" size={16} color={colors.onAccent} />}
        </View>
      </Pressable>
      {!compact && <View style={{ flexDirection: "row", gap: 14 }}>
        <Pressable onPress={pick} hitSlop={6}>
          <Text style={styles.link}>{isImage(value) ? "Changer la photo" : "Choisir une photo"}</Text>
        </Pressable>
        {isImage(value) && onReset && (
          <Pressable onPress={onReset} hitSlop={6}>
            <Text style={[styles.link, { color: colors.muted }]}>{resetLabel}</Text>
          </Pressable>
        )}
      </View>}
    </View>
  );
}

// Photo jointe à une publication.
export function PostImage({ uri, big = false }: { uri: string; big?: boolean }) {
  const [ratio, setRatio] = useState(4 / 3);
  return (
    <Image
      source={{ uri: imageUri(uri) }}
      onLoad={(e) => {
        const s = e.nativeEvent.source;
        if (s?.width && s?.height) setRatio(Math.max(0.6, Math.min(1.9, s.width / s.height)));
      }}
      style={[styles.postImage, { aspectRatio: ratio, maxHeight: big ? 520 : 380 }]}
      resizeMode="cover"
      accessibilityLabel="Photo de la publication"
    />
  );
}

const styles = StyleSheet.create({
  cam: {
    position: "absolute",
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: colors.accent,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 2,
    borderColor: colors.bg,
  },
  link: { color: colors.link, fontWeight: "600", fontSize: 13.5 },
  postImage: { width: "100%", borderRadius: 16, marginTop: 8, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.panel2 },
});
