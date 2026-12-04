import { router, useLocalSearchParams } from "expo-router";
import { useRef, useState } from "react";
import { Animated, KeyboardAvoidingView, type GestureResponderEvent, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Comment } from "../../../../shared/types";
import { FadeIn, HeartBurst, TypingDots, usePop } from "../../components/motion";
import { PostImage } from "../../components/media";
import { PostActions } from "../../components/PostCard";
import { Avatar, Button, Empty, Icon, IconButton, NameLine, RichText, Spinner, TopBar, openAuthor, styles as ui, useAuthorInfo } from "../../components/ui";
import { api } from "../../lib/api";
import { useClock } from "../../lib/clock";
import { confirm, countComments, formatCount, visibleComments } from "../../lib/format";
import { haptic } from "../../lib/haptics";
import { useStore } from "../../lib/store";
import { colors } from "../../lib/theme";

function CommentItem({ c, postId, onReply, depth = 0 }: { c: Comment; postId: string; onReply: (c: Comment) => void; depth?: number }) {
  const info = useAuthorInfo()(c.author);
  const run = useStore((s) => s.run);
  const now = useClock();
  const pop = usePop(c.liked);
  // Un commentaire qui vient d'« arriver » glisse en place ; les anciens s'affichent directement.
  const fresh = now - c.createdAt < 2500;
  return (
    <FadeIn animate={fresh} from={depth ? "left" : "bottom"} style={depth ? s.reply : s.comment}>
      <View style={{ flexDirection: "row", gap: 10 }}>
        <Avatar info={info} size={depth ? 32 : 40} onPress={() => openAuthor(info)} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <NameLine info={info} time={c.createdAt} />
          <RichText text={c.text} />
          <View style={[ui.row, { gap: 18, marginTop: 6 }]}>
            <Pressable onPress={() => onReply(c)} hitSlop={6}>
              <Text style={s.link}>Répondre</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                haptic.light();
                void run((p, u) => api.likeComment(p, u, postId, c.id));
              }}
              style={[ui.row, { gap: 4 }]}
              hitSlop={8}
            >
              <Animated.View style={pop}>
                <Icon name="like" size={15} color={c.liked ? colors.like : colors.muted} filled={c.liked} />
              </Animated.View>
              <Text style={{ color: c.liked ? colors.like : colors.muted, fontSize: 12.5 }}>{formatCount(c.likes)}</Text>
            </Pressable>
          </View>
        </View>
      </View>
      {c.replies.length > 0 && (
        <View style={s.replies}>
          {c.replies.map((r) => (
            <CommentItem key={r.id} c={r} postId={postId} onReply={onReply} depth={depth + 1} />
          ))}
        </View>
      )}
    </FadeIn>
  );
}

export default function PostScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const now = useClock();
  const data = useStore((s) => s.data);
  const run = useStore((s) => s.run);
  const authorInfo = useAuthorInfo();
  const [text, setText] = useState("");
  const [replyTo, setReplyTo] = useState<Comment | null>(null);
  const [burst, setBurst] = useState(0);
  const lastTap = useRef(0);

  const post = data?.state.posts.find((p) => p.id === id);
  if (!data) return <Spinner />;
  if (!post)
    return (
      <View style={ui.screen}>
        <TopBar title="Publication" back />
        <Empty text="Cette publication n'existe plus." />
      </View>
    );

  const info = authorInfo(post.author);
  const replyInfo = replyTo ? authorInfo(replyTo.author) : null;
  const comments = visibleComments(post.comments, now);
  // Un commentaire est « en route » s'il est programmé pour plus tard.
  const incoming = countComments(post.comments) > countComments(comments);

  const onTextPress = (e: GestureResponderEvent) => {
    const t = e.nativeEvent.timestamp;
    if (t - lastTap.current < 320) {
      setBurst((b) => b + 1);
      haptic.success();
      if (!post.liked) void run((p, u) => api.like(p, u, post.id));
    }
    lastTap.current = t;
  };

  const submit = () => {
    const t = text.trim();
    if (!t) return;
    const prefix = replyInfo && !replyInfo.isMe && !t.includes(`@${replyInfo.handle}`) ? `@${replyInfo.handle} ` : "";
    haptic.light();
    void run((p, u) => api.comment(p, u, post.id, prefix + t, replyTo?.id));
    setText("");
    setReplyTo(null);
  };

  const remove = async () => {
    if (!(await confirm("Supprimer cette publication ?"))) return;
    await run((p, u) => api.deletePost(p, u, post.id));
    router.back();
  };

  return (
    <KeyboardAvoidingView style={ui.screen} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <TopBar title="Publication" back right={<IconButton name="trash" label="Supprimer" onPress={remove} />} />
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 24 }}>
        <View style={s.detail}>
          <Pressable style={[ui.row, { gap: 12 }]} onPress={() => openAuthor(info)}>
            <Avatar info={info} size={52} />
            <View style={{ flex: 1 }}>
              <NameLine info={info} big />
              <Text style={ui.handle}>@{info.handle}</Text>
            </View>
          </Pressable>
          <Pressable onPress={onTextPress} style={{ marginTop: 12 }}>
            {!!post.text && <RichText text={post.text} size={18} />}
            {post.image && <PostImage uri={post.image} big />}
            <HeartBurst trigger={burst} />
          </Pressable>
          <Text style={[ui.muted, { marginTop: 12 }]}>
            {new Date(post.createdAt).toLocaleString("fr-FR", { hour: "2-digit", minute: "2-digit", day: "numeric", month: "long" })}
          </Text>
          <PostActions post={post} big />
        </View>

        <View style={[ui.row, ui.sep, { justifyContent: "space-between", padding: 12 }]}>
          {post.pending || incoming ? (
            <View style={[ui.row, { gap: 10 }]}>
              <TypingDots color={colors.like} />
              <Text style={ui.muted}>{post.pending ? "Les réactions arrivent…" : "D'autres commentaires arrivent…"}</Text>
            </View>
          ) : (
            <Button variant="ghost" icon="sparkle" label="Plus de réactions" onPress={() => run((p, u) => api.moreReactions(p, u, post.id))} />
          )}
          <Text style={ui.muted}>{countComments(comments)} commentaires</Text>
        </View>
        {!!post.error && !post.pending && <Text style={{ color: colors.danger, padding: 12 }}>⚠ {post.error}</Text>}

        {comments.map((c) => (
          <CommentItem key={c.id} c={c} postId={post.id} onReply={setReplyTo} />
        ))}
      </ScrollView>

      <View style={[s.composer, { paddingBottom: 10 + insets.bottom }]}>
        {replyInfo && (
          <View style={[ui.row, { gap: 8, paddingBottom: 6 }]}>
            <Text style={ui.muted}>
              En réponse à <Text style={{ fontWeight: "700", color: colors.text }}>@{replyInfo.handle}</Text>
            </Text>
            <Pressable onPress={() => setReplyTo(null)}>
              <Text style={s.link}>annuler</Text>
            </Pressable>
          </View>
        )}
        <View style={[ui.row, { gap: 8 }]}>
          <TextInput
            value={text}
            onChangeText={setText}
            onSubmitEditing={submit}
            placeholder={replyInfo ? `Répondre à ${replyInfo.name}…` : "Publier votre réponse…"}
            placeholderTextColor={colors.muted}
            style={s.input}
            returnKeyType="send"
          />
          <IconButton name="send" label="Envoyer" accent disabled={!text.trim()} onPress={submit} />
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  detail: { padding: 14, borderBottomWidth: 1, borderBottomColor: colors.line },
  comment: { paddingHorizontal: 14, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: colors.line },
  reply: { paddingTop: 10 },
  replies: { marginLeft: 20, paddingLeft: 16, borderLeftWidth: 2, borderLeftColor: colors.line },
  link: { color: colors.link, fontSize: 13.5, fontWeight: "600" },
  composer: { borderTopWidth: 1, borderTopColor: colors.line, backgroundColor: colors.panel, paddingHorizontal: 12, paddingTop: 8 },
  input: { flex: 1, borderRadius: 999, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.bg, paddingHorizontal: 16, paddingVertical: 10, color: colors.text, fontSize: 15 },
});
