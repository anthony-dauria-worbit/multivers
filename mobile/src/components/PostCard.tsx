import { router } from "expo-router";
import { Animated, Pressable, StyleSheet, Text, View } from "react-native";
import type { Post } from "../../../shared/types";
import { api } from "../lib/api";
import { useClock } from "../lib/clock";
import { countComments, displayedStats, formatCount, visibleComments } from "../lib/format";
import { haptic } from "../lib/haptics";
import { useStore } from "../lib/store";
import { colors } from "../lib/theme";
import { PostImage } from "./media";
import { FadeIn, Pulse, Skeleton, usePop } from "./motion";
import { Avatar, Icon, NameLine, RichText, openAuthor, useAuthorInfo, type IconName } from "./ui";

function Action({ icon, value, color, onPress, filled = false, size, popKey }: { icon: IconName; value: number; color: string; onPress?: () => void; filled?: boolean; size: number; popKey?: unknown }) {
  const pop = usePop(popKey);
  return (
    <Pressable onPress={onPress} hitSlop={10} style={({ pressed }) => [styles.action, pressed && { opacity: 0.6 }]} disabled={!onPress}>
      <Animated.View style={pop}>
        <Icon name={icon} size={size} color={color} filled={filled} />
      </Animated.View>
      <Text style={[styles.actionText, { color }]}>{formatCount(value)}</Text>
    </Pressable>
  );
}

export function PostActions({ post, big = false }: { post: Post; big?: boolean }) {
  const now = useClock();
  const run = useStore((s) => s.run);
  const st = displayedStats(post, now);
  const size = big ? 22 : 18;
  const nComments = countComments(visibleComments(post.comments, now));
  return (
    <View style={[styles.actions, big && styles.actionsBig]}>
      <Action icon="comment" value={nComments} color={colors.muted} size={size} onPress={() => router.push(`/post/${post.id}`)} />
      <Action
        icon="repost"
        value={st.reposts}
        color={post.reposted ? colors.repost : colors.muted}
        size={size}
        popKey={post.reposted}
        onPress={() => {
          haptic.light();
          void run((p, u) => api.repost(p, u, post.id));
        }}
      />
      <Action
        icon="like"
        value={st.likes}
        color={post.liked ? colors.like : colors.muted}
        size={size}
        filled={post.liked}
        popKey={post.liked}
        onPress={() => {
          haptic.light();
          void run((p, u) => api.like(p, u, post.id));
        }}
      />
      <Action icon="views" value={st.views} color={colors.muted} size={size} />
    </View>
  );
}

export function LiveBadge({ label = "réactions en direct" }: { label?: string }) {
  return (
    <Pulse style={styles.live}>
      <View style={styles.liveDot} />
      <Text style={styles.liveText}>{label}</Text>
    </Pulse>
  );
}

export function PostCard({ post }: { post: Post }) {
  const now = useClock();
  const info = useAuthorInfo()(post.author);
  // Seules les publications toutes récentes s'animent (pas tout l'historique à chaque affichage).
  const fresh = now - post.createdAt < 6000;
  return (
    <FadeIn animate={fresh} from="top">
      <Pressable onPress={() => router.push(`/post/${post.id}`)} style={({ pressed }) => [styles.card, pressed && { backgroundColor: "rgba(255,255,255,0.03)" }]}>
        <Avatar info={info} onPress={() => openAuthor(info)} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Pressable onPress={() => openAuthor(info)}>
            <NameLine info={info} time={post.createdAt} />
          </Pressable>
          {!!post.text && <RichText text={post.text} />}
          {post.image && <PostImage uri={post.image} />}
          <PostActions post={post} />
          {post.pending && <LiveBadge />}
          {!!post.error && !post.pending && <Text style={styles.error}>⚠ {post.error}</Text>}
        </View>
      </Pressable>
    </FadeIn>
  );
}

export function PostSkeleton() {
  return (
    <View style={styles.card}>
      <Skeleton style={{ width: 44, height: 44, borderRadius: 22 }} />
      <View style={{ flex: 1, gap: 8, paddingTop: 2 }}>
        <Skeleton style={{ width: "45%", height: 13 }} />
        <Skeleton style={{ width: "95%", height: 12 }} />
        <Skeleton style={{ width: "70%", height: 12 }} />
        <View style={{ flexDirection: "row", justifyContent: "space-between", marginTop: 6, maxWidth: 380 }}>
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} style={{ width: 34, height: 12 }} />
          ))}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: "row", gap: 12, paddingHorizontal: 14, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: colors.line },
  actions: { flexDirection: "row", justifyContent: "space-between", marginTop: 10, maxWidth: 400 },
  actionsBig: { maxWidth: undefined, paddingVertical: 12, paddingHorizontal: 6, borderTopWidth: 1, borderTopColor: colors.line, marginTop: 12 },
  action: { flexDirection: "row", alignItems: "center", gap: 5, minWidth: 48 },
  actionText: { fontSize: 13.5, fontVariant: ["tabular-nums"] },
  live: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 8 },
  liveDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.like },
  liveText: { fontSize: 12, color: colors.like, fontWeight: "600" },
  error: { marginTop: 6, fontSize: 13, color: colors.danger },
});
