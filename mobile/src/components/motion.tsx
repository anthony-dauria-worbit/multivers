// Briques d'animation, basées sur l'API Animated de React Native (web + natif, sans dépendance).
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, Easing, Platform, Pressable, StyleSheet, type PressableProps, type StyleProp, type ViewStyle } from "react-native";
import { colors } from "../lib/theme";

const native = Platform.OS !== "web";

// Apparition : fondu + glissement. `animate=false` pour afficher directement (contenus anciens).
export function FadeIn({
  children,
  from = "bottom",
  delay = 0,
  duration = 320,
  animate = true,
  style,
}: {
  children: ReactNode;
  from?: "bottom" | "top" | "left" | "right" | "scale";
  delay?: number;
  duration?: number;
  animate?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const v = useState(() => new Animated.Value(animate ? 0 : 1))[0];
  useEffect(() => {
    if (!animate) return;
    Animated.timing(v, { toValue: 1, duration, delay, easing: Easing.out(Easing.cubic), useNativeDriver: native }).start();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const d = 14;
  const transform =
    from === "scale"
      ? [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.85, 1] }) }]
      : from === "left" || from === "right"
        ? [{ translateX: v.interpolate({ inputRange: [0, 1], outputRange: [from === "left" ? -d : d, 0] }) }]
        : [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [from === "top" ? -d : d, 0] }) }];
  return <Animated.View style={[style, { opacity: v, transform }]}>{children}</Animated.View>;
}

// Propriétés de placement : elles vont sur le conteneur extérieur pour que flex, marges, etc. fonctionnent.
const OUTER_KEYS = new Set([
  "flex", "flexGrow", "flexShrink", "flexBasis", "alignSelf", "width", "minWidth", "maxWidth", "height",
  "margin", "marginTop", "marginBottom", "marginLeft", "marginRight", "marginHorizontal", "marginVertical",
  "position", "top", "left", "right", "bottom", "zIndex",
]);

// Bouton qui « s'enfonce » légèrement à l'appui.
export function PressableScale({ children, style, scaleTo = 0.96, ...props }: PressableProps & { style?: StyleProp<ViewStyle>; scaleTo?: number; children: ReactNode }) {
  const s = useState(() => new Animated.Value(1))[0];
  const to = (value: number) => Animated.spring(s, { toValue: value, useNativeDriver: native, speed: 40, bounciness: value === 1 ? 8 : 0 }).start();
  const flat = (StyleSheet.flatten(style) ?? {}) as Record<string, unknown>;
  const outer: Record<string, unknown> = {};
  const inner: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(flat)) (OUTER_KEYS.has(k) ? outer : inner)[k] = v;
  if (outer.flex !== undefined || outer.width !== undefined || outer.height !== undefined) inner.flexGrow = 1;
  return (
    <Pressable {...props} style={outer as ViewStyle} onPressIn={(e) => (to(scaleTo), props.onPressIn?.(e))} onPressOut={(e) => (to(1), props.onPressOut?.(e))}>
      <Animated.View style={[inner as ViewStyle, { transform: [{ scale: s }] }]}>{children}</Animated.View>
    </Pressable>
  );
}

// « Pop » quand `trigger` change (ex. : like).
export function usePop(trigger: unknown) {
  const s = useState(() => new Animated.Value(1))[0];
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    s.setValue(0.6);
    Animated.spring(s, { toValue: 1, useNativeDriver: native, speed: 14, bounciness: 18 }).start();
  }, [trigger]); // eslint-disable-line react-hooks/exhaustive-deps
  return { transform: [{ scale: s }] };
}

// Pulsation en boucle (indicateur « en direct »).
export function Pulse({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const v = useState(() => new Animated.Value(1))[0];
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(v, { toValue: 0.35, duration: 700, useNativeDriver: native }),
        Animated.timing(v, { toValue: 1, duration: 700, useNativeDriver: native }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [v]);
  return <Animated.View style={[style, { opacity: v }]}>{children}</Animated.View>;
}

// Trois points qui rebondissent (« en train d'écrire »).
export function TypingDots({ color = colors.muted }: { color?: string }) {
  const dots = useState(() => [0, 1, 2].map(() => new Animated.Value(0)))[0];
  useEffect(() => {
    const loops = dots.map((d, i) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(i * 140),
          Animated.timing(d, { toValue: 1, duration: 280, easing: Easing.out(Easing.quad), useNativeDriver: native }),
          Animated.timing(d, { toValue: 0, duration: 280, easing: Easing.in(Easing.quad), useNativeDriver: native }),
          Animated.delay((2 - i) * 140 + 200),
        ]),
      ),
    );
    loops.forEach((l) => l.start());
    return () => loops.forEach((l) => l.stop());
  }, [dots]);
  return (
    <Animated.View style={{ flexDirection: "row", gap: 4, alignItems: "center", height: 14 }}>
      {dots.map((d, i) => (
        <Animated.View
          key={i}
          style={{
            width: 7,
            height: 7,
            borderRadius: 4,
            backgroundColor: color,
            opacity: d.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] }),
            transform: [{ translateY: d.interpolate({ inputRange: [0, 1], outputRange: [0, -4] }) }],
          }}
        />
      ))}
    </Animated.View>
  );
}

// Bloc gris qui « respire » : squelette de chargement.
export function Skeleton({ style }: { style?: StyleProp<ViewStyle> }) {
  const v = useState(() => new Animated.Value(0.4))[0];
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(v, { toValue: 0.9, duration: 650, useNativeDriver: native }),
        Animated.timing(v, { toValue: 0.4, duration: 650, useNativeDriver: native }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [v]);
  return <Animated.View style={[{ backgroundColor: colors.panel2, borderRadius: 8 }, style, { opacity: v }]} />;
}

// Grand cœur qui apparaît puis s'efface (double-tap pour liker).
export function HeartBurst({ trigger }: { trigger: number }) {
  const v = useState(() => new Animated.Value(0))[0];
  useEffect(() => {
    if (!trigger) return;
    v.setValue(0);
    Animated.sequence([
      Animated.spring(v, { toValue: 1, useNativeDriver: native, speed: 16, bounciness: 14 }),
      Animated.timing(v, { toValue: 2, duration: 350, delay: 250, useNativeDriver: native }),
    ]).start();
  }, [trigger, v]);
  return (
    <Animated.Text
      pointerEvents="none"
      style={{
        position: "absolute",
        alignSelf: "center",
        top: "30%",
        fontSize: 84,
        opacity: v.interpolate({ inputRange: [0, 0.3, 1, 2], outputRange: [0, 1, 1, 0] }),
        transform: [{ scale: v.interpolate({ inputRange: [0, 1, 2], outputRange: [0.3, 1, 1.25] }) }],
      }}
    >
      ❤️
    </Animated.Text>
  );
}
