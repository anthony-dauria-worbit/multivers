import { useEffect, useRef } from "react";
import { Pressable, StyleSheet, Text, TextInput, View, type TextInputInstance } from "react-native";
import { colors } from "../lib/theme";

// Saisie d'un code à 6 chiffres : 6 cases visuelles, un seul champ réel (copier-coller et
// remplissage automatique du code reçu par e-mail / SMS compris).
export function CodeInput({ value, onChange, onComplete, error }: { value: string; onChange: (v: string) => void; onComplete?: (v: string) => void; error?: boolean }) {
  const ref = useRef<TextInputInstance>(null);
  useEffect(() => {
    setTimeout(() => ref.current?.focus(), 150);
  }, []);
  return (
    <Pressable onPress={() => ref.current?.focus()} style={s.row} accessibilityLabel="Code à 6 chiffres">
      {Array.from({ length: 6 }).map((_, i) => {
        const filled = i < value.length;
        const active = i === value.length;
        return (
          <View key={i} style={[s.box, filled && s.filled, active && s.active, error && s.error]}>
            <Text style={s.digit}>{value[i] ?? ""}</Text>
          </View>
        );
      })}
      <TextInput
        ref={ref}
        value={value}
        onChangeText={(t) => {
          const v = t.replace(/\D/g, "").slice(0, 6);
          onChange(v);
          if (v.length === 6) onComplete?.(v);
        }}
        keyboardType="number-pad"
        textContentType="oneTimeCode"
        autoComplete="one-time-code"
        maxLength={6}
        style={s.hidden}
        caretHidden
      />
    </Pressable>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: "row", gap: 8, justifyContent: "center" },
  box: { width: 46, height: 56, borderRadius: 12, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.bg, alignItems: "center", justifyContent: "center" },
  filled: { borderColor: "#4a3a1e" },
  active: { borderColor: colors.accent, borderWidth: 2 },
  error: { borderColor: colors.danger },
  digit: { color: colors.text, fontSize: 24, fontWeight: "800" },
  hidden: { position: "absolute", opacity: 0.01, width: "100%", height: "100%", color: "transparent" },
});
