import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect, useRef, useState } from "react";
import { AppState, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import type { PersonaField } from "../../../shared/types";
import { api } from "../lib/api";
import { confirm } from "../lib/format";
import { haptic } from "../lib/haptics";
import { useStore } from "../lib/store";
import { PROFILE_COLORS, colors } from "../lib/theme";
import { AvatarPicker } from "./media";
import { FadeIn, TypingDots } from "./motion";
import { Button, Icon, styles as ui } from "./ui";

const EMOJIS = ["🧙", "🦊", "🐉", "🦉", "🌙", "⚡", "🐍", "🦁", "🦅", "🦡", "🌸", "🎩", "👑", "🐺", "🍀", "😎"];

interface Draft {
  name: string;
  avatar: string;
  color: string;
  description: string;
  age: string;
  appearance: string;
  personality: string;
  backstory: string;
}

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <View style={s.section}>
      <Text style={s.sectionTitle}>{title}</Text>
      {hint && <Text style={ui.muted}>{hint}</Text>}
      {children}
    </View>
  );
}

// Petit bouton ✨ à droite du libellé : génère (ou régénère) ce seul champ.
function Magic({ onPress, busy }: { onPress?: () => void; busy?: boolean }) {
  if (!onPress) return null;
  return (
    <Pressable onPress={onPress} hitSlop={8} style={s.magic} accessibilityLabel={busy ? "Annuler la génération" : "Générer avec l'IA"}>
      {busy ? <TypingDots color={colors.accent} /> : <Icon name="wand" size={15} color={colors.accent} />}
    </Pressable>
  );
}

function Label({ label, required, onMagic, busy }: { label: string; required?: boolean; onMagic?: () => void; busy?: boolean }) {
  return (
    <View style={s.labelRow}>
      <Text style={ui.fieldLabel}>
        {label}
        {required && <Text style={{ color: colors.accent }}> *</Text>}
      </Text>
      <Magic onPress={onMagic} busy={busy} />
    </View>
  );
}

function Input({
  label,
  required,
  error,
  onMagic,
  busy,
  ...props
}: React.ComponentProps<typeof TextInput> & { label: string; required?: boolean; error?: boolean; onMagic?: () => void; busy?: boolean }) {
  return (
    <View style={{ gap: 6 }}>
      <Label label={label} required={required} onMagic={onMagic} busy={busy} />
      <TextInput
        placeholderTextColor={colors.muted}
        {...props}
        editable={!busy}
        style={[ui.input, props.multiline && { minHeight: 84, textAlignVertical: "top" }, error && { borderColor: colors.danger }, busy && { opacity: 0.5 }, props.style]}
      />
    </View>
  );
}

function UniverseField({
  field,
  value,
  onChange,
  error,
  onMagic,
  busy,
}: {
  field: PersonaField;
  value: string;
  onChange: (v: string) => void;
  error?: boolean;
  onMagic?: () => void;
  busy?: boolean;
}) {
  if (field.type === "select") {
    return (
      <View style={{ gap: 6 }}>
        <Label label={field.label} required={field.required} onMagic={onMagic} busy={busy} />
        <View style={[s.chips, error && { borderColor: colors.danger, borderWidth: 1, borderRadius: 12, padding: 4 }]}>
          {field.options?.map((o) => (
            <Pressable key={o} onPress={() => (haptic.tap(), onChange(value === o ? "" : o))} style={[s.chip, value === o && s.chipOn]}>
              <Text style={[s.chipText, value === o && { color: colors.accent }]}>{o}</Text>
            </Pressable>
          ))}
        </View>
      </View>
    );
  }
  return <Input label={field.label} required={field.required} error={error} value={value} onChangeText={onChange} placeholder={field.placeholder} onMagic={onMagic} busy={busy} />;
}

// Brouillon enregistré sur l'appareil (par compte, univers et persona) : rien n'est perdu si l'app
// est fermée, rechargée ou mise en veille avant l'enregistrement.
const draftKey = (accountId: string | undefined, universeId: string, personaId?: string) => `multivers.personaDraft.${accountId ?? "?"}.${universeId}.${personaId ?? "new"}`;
interface SavedDraft {
  d: Draft;
  extra: Record<string, string>;
  savedAt: number;
}

// Création / modification d'une persona : identité, description détaillée et champs propres à l'univers.
export function PersonaForm({ personaId, onDone, onCancel }: { personaId?: string; onDone: (id: string) => void; onCancel?: () => void }) {
  const profiles = useStore((s) => s.profiles);
  const current = useStore((s) => s.profileId);
  const universeId = useStore((s) => s.universeId);
  const universe = useStore((s) => s.universes.find((u) => u.id === s.universeId));
  const loadProfiles = useStore((s) => s.loadProfiles);
  const selectProfile = useStore((s) => s.selectProfile);
  const showToast = useStore((s) => s.showToast);
  const existing = personaId ? profiles.find((p) => p.id === personaId) : undefined;
  const fields = universe?.personaFields ?? [];

  const [d, setD] = useState<Draft>(() => ({
    name: existing?.name ?? "",
    avatar: existing?.avatar ?? EMOJIS[0],
    color: existing?.color ?? PROFILE_COLORS[0],
    description: existing?.description ?? "",
    age: existing?.age ?? "",
    appearance: existing?.appearance ?? "",
    personality: existing?.personality ?? "",
    backstory: existing?.backstory ?? "",
  }));
  const [extra, setExtra] = useState<Record<string, string>>(() =>
    personaId && personaId === current ? { ...(useStore.getState().data?.state.persona.extra ?? {}) } : {},
  );
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);

  // ---------- Brouillon automatique ----------
  const accountId = useStore((s) => s.account?.id);
  const key = draftKey(accountId, universeId, personaId);
  const [draftReady, setDraftReady] = useState(false); // brouillon lu (on n'écrit pas avant)
  const [restored, setRestored] = useState<number | null>(null); // date du brouillon restauré
  useEffect(() => {
    let alive = true;
    AsyncStorage.getItem(key)
      .then((raw) => {
        if (!alive || !raw) return;
        const saved = JSON.parse(raw) as SavedDraft;
        setD((x) => ({ ...x, ...saved.d }));
        setExtra((x) => ({ ...x, ...saved.extra }));
        setRestored(saved.savedAt);
      })
      .catch(() => {})
      .finally(() => alive && setDraftReady(true));
    return () => {
      alive = false;
    };
  }, [key]);
  const pristine = useRef(true); // pas d'écriture tant que rien n'a changé depuis l'ouverture
  useEffect(() => {
    if (!draftReady) return;
    if (pristine.current) {
      pristine.current = false;
      return;
    }
    const t = setTimeout(() => {
      void AsyncStorage.setItem(key, JSON.stringify({ d, extra, savedAt: Date.now() } satisfies SavedDraft)).catch(() => {});
    }, 400);
    return () => clearTimeout(t);
  }, [d, extra, draftReady, key]);
  const discardDraft = async () => {
    if (!(await confirm("Effacer ce brouillon et repartir de zéro ?"))) return;
    await AsyncStorage.removeItem(key).catch(() => {});
    pristine.current = true;
    setRestored(null);
    setD({
      name: existing?.name ?? "",
      avatar: existing?.avatar ?? EMOJIS[0],
      color: existing?.color ?? PROFILE_COLORS[0],
      description: existing?.description ?? "",
      age: existing?.age ?? "",
      appearance: existing?.appearance ?? "",
      personality: existing?.personality ?? "",
      backstory: existing?.backstory ?? "",
    });
    setExtra({});
  };

  // Persona différente de celle en cours : on charge ses champs d'univers depuis le serveur.
  useEffect(() => {
    if (!personaId || personaId === current) return;
    api
      .state(personaId, universeId)
      .then((r) => setExtra({ ...(r.state.persona.extra ?? {}) }))
      .catch(() => {});
  }, [personaId, current, universeId]);

  const set = (k: keyof Draft) => (v: string) => setD((x) => ({ ...x, [k]: v }));

  // ✨ Génération : "all" = tous les champs vides ; sinon un seul champ (« base:appearance », « extra:house »).
  // Une génération ne doit jamais figer le formulaire : un nouvel appui l'annule, l'enregistrement
  // aussi, et une réponse arrivée après annulation est ignorée.
  const [generating, setGenerating] = useState<string | null>(null);
  const genId = useRef(0);
  const genStartedAt = useRef(0);
  const cancelGeneration = () => {
    genId.current++;
    genStartedAt.current = 0;
    setGenerating(null);
  };
  // Retour dans l'app (iPhone : requête suspendue pendant la veille) : génération trop ancienne annulée.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (st) => {
      if (st === "active" && genStartedAt.current && Date.now() - genStartedAt.current > 45_000) {
        genId.current++;
        genStartedAt.current = 0;
        setGenerating(null);
        showToast("La génération a été interrompue pendant la mise en veille. Touche ✨ pour réessayer.", "info");
      }
    });
    return () => sub.remove();
  }, [showToast]);
  const magic = async (target: "all" | string) => {
    if (generating) {
      haptic.tap();
      cancelGeneration();
      if (generating === target) return showToast("Génération annulée", "info");
    }
    haptic.medium();
    const id = ++genId.current;
    genStartedAt.current = Date.now();
    setGenerating(target);
    try {
      const { name, age, description, appearance, personality, backstory } = d;
      const r = await api.assistPersona({
        universeId,
        fields: { name, age, description, appearance, personality, backstory },
        extra,
        targets: target === "all" ? [] : [target],
      });
      if (id !== genId.current) return; // annulée entre-temps
      setD((x) => ({ ...x, ...(r.fields as Partial<Draft>) }));
      setExtra(r.extra);
      haptic.success();
    } catch (e) {
      if (id === genId.current) showToast((e as Error).message);
    } finally {
      if (id === genId.current) {
        genStartedAt.current = 0;
        setGenerating(null);
      }
    }
  };
  const busy = (t: string) => generating === "all" || generating === t;
  const emptyCount =
    (["name", "age", "description", "appearance", "personality", "backstory"] as const).filter((k) => !d[k].trim()).length +
    fields.filter((f) => !extra[f.id]?.trim()).length;
  const missing = {
    name: !d.name.trim(),
    appearance: !d.appearance.trim(),
    personality: !d.personality.trim(),
    backstory: !d.backstory.trim(),
    ...Object.fromEntries(fields.filter((f) => f.required).map((f) => [f.id, !extra[f.id]?.trim()])),
  } as Record<string, boolean>;
  const invalid = Object.values(missing).some(Boolean);
  const err = (k: string) => tried && missing[k];

  const save = async () => {
    if (saving) return;
    if (generating) cancelGeneration();
    setTried(true);
    if (invalid) {
      haptic.medium();
      return showToast("Complète les champs marqués d'une étoile.");
    }
    setSaving(true);
    try {
      const id = personaId ? (await api.updateProfile(personaId, d)).id : (await api.createProfile(d)).id;
      // Champs propres à l'univers ; le statut sert aussi de rôle dans l'univers.
      const status = extra.status?.trim();
      await api.settings(id, universeId, { persona: { extra, ...(status ? { role: status } : {}) } });
      await AsyncStorage.removeItem(key).catch(() => {});
      await loadProfiles();
      haptic.success();
      if (!personaId) await selectProfile(id);
      else if (personaId === current) await useStore.getState().refresh();
      showToast(personaId ? "Persona enregistrée" : `Bienvenue, ${d.name} !`, "success");
      onDone(id);
    } catch (e) {
      showToast((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!personaId || !(await confirm(`Supprimer la persona « ${existing?.name} » et toutes ses données (publications, conversations, souvenirs) ? C'est définitif.`))) return;
    try {
      await api.deleteProfile(personaId);
      if (personaId === current) await selectProfile(null);
      await loadProfiles();
      onCancel?.();
    } catch (e) {
      showToast((e as Error).message);
    }
  };

  return (
    <FadeIn style={s.form}>
      {restored && (
        <View style={s.draft}>
          <Icon name="quill" size={16} color={colors.accent} />
          <Text style={[ui.muted, { flex: 1 }]}>Brouillon retrouvé : tu reprends là où tu t’étais arrêté·e.</Text>
          <Pressable onPress={discardDraft} hitSlop={8}>
            <Text style={{ color: colors.danger, fontWeight: "600", fontSize: 13 }}>Effacer</Text>
          </Pressable>
        </View>
      )}
      <Pressable onPress={() => magic("all")} disabled={!generating && emptyCount === 0} style={[s.magicAll, !generating && emptyCount === 0 && { opacity: 0.6 }]}>
        {generating === "all" ? <TypingDots color={colors.onAccent} /> : <Icon name="wand" size={18} color={colors.onAccent} />}
        <View style={{ flex: 1 }}>
          <Text style={s.magicAllTitle}>{generating === "all" ? "L’IA imagine ton personnage…" : emptyCount === 0 ? "Tout est rempli" : "Compléter avec l’IA"}</Text>
          <Text style={s.magicAllHint}>
            {generating === "all"
              ? "Touche à nouveau pour annuler."
              : emptyCount === 0
              ? "Utilise les ✨ à côté d’un champ pour en proposer une autre version."
              : `Remplit les ${emptyCount} champ${emptyCount > 1 ? "s" : ""} vide${emptyCount > 1 ? "s" : ""} en respectant ce que tu as déjà écrit.`}
          </Text>
        </View>
      </Pressable>
      <Section title="Identité">
        <AvatarPicker value={d.avatar} color={d.color} onChange={set("avatar")} onReset={() => set("avatar")(EMOJIS[0])} />
        <View style={s.chips}>
          {EMOJIS.map((e) => (
            <Pressable key={e} onPress={() => (haptic.tap(), set("avatar")(e))} style={[s.emoji, d.avatar === e && s.emojiOn]}>
              <Text style={{ fontSize: 22 }}>{e}</Text>
            </Pressable>
          ))}
        </View>
        <View style={s.chips}>
          {PROFILE_COLORS.map((c) => (
            <Pressable key={c} onPress={() => set("color")(c)} style={[s.color, { backgroundColor: c }, d.color === c && s.colorOn]} />
          ))}
        </View>
        <Input label="Nom" required error={err("name")} value={d.name} onChangeText={set("name")} placeholder="Ex. : Léa Moreau" onMagic={() => magic("base:name")} busy={busy("base:name")} />
        <Input label="Âge" value={d.age} onChangeText={set("age")} placeholder="Ex. : 16 ans" onMagic={() => magic("base:age")} busy={busy("base:age")} />
        <Input
          label="En une phrase"
          value={d.description}
          onChangeText={set("description")}
          placeholder="Ex. : Nouvelle élève discrète au regard malicieux."
          onMagic={() => magic("base:description")}
          busy={busy("base:description")}
        />
      </Section>

      <Section title="Description" hint="Les personnages s'en serviront pour te répondre : plus c'est précis, plus c'est vivant. Touche ✨ pour une proposition de l'IA.">
        <Input
          label="Physique"
          required
          error={err("appearance")}
          multiline
          value={d.appearance}
          onChangeText={set("appearance")}
          onMagic={() => magic("base:appearance")}
          busy={busy("base:appearance")}
          placeholder="Ex. : grande, cheveux roux en bataille, taches de rousseur, toujours une écharpe trop longue."
        />
        <Input
          label="Personnalité"
          required
          error={err("personality")}
          multiline
          value={d.personality}
          onChangeText={set("personality")}
          onMagic={() => magic("base:personality")}
          busy={busy("base:personality")}
          placeholder="Ex. : curieuse, têtue, répartie facile, déteste l'injustice, un peu rebelle."
        />
        <Input
          label="Histoire"
          required
          error={err("backstory")}
          multiline
          value={d.backstory}
          onChangeText={set("backstory")}
          onMagic={() => magic("base:backstory")}
          busy={busy("base:backstory")}
          placeholder="Ex. : élevée par sa grand-mère à Lyon, transférée de Beauxbâtons après un incident qu'elle préfère taire…"
          style={{ minHeight: 120 }}
        />
      </Section>

      {fields.length > 0 && (
        <Section title={`Dans ${universe?.name ?? "cet univers"}`}>
          {fields.map((f) => (
            <UniverseField
              key={f.id}
              field={f}
              value={extra[f.id] ?? ""}
              error={err(f.id)}
              onChange={(v) => setExtra((x) => ({ ...x, [f.id]: v }))}
              onMagic={() => magic(`extra:${f.id}`)}
              busy={busy(`extra:${f.id}`)}
            />
          ))}
        </Section>
      )}

      <Button label={saving ? "Enregistrement…" : personaId ? "Enregistrer" : "Créer la persona"} disabled={saving} onPress={save} />
      {onCancel && <Button variant="ghost" label="Annuler" onPress={onCancel} />}
      {personaId && <Button variant="danger" label="Supprimer cette persona" onPress={remove} />}
      <Text style={[ui.muted, { textAlign: "center", fontSize: 12 }]}>* champs obligatoires · brouillon enregistré automatiquement sur cet appareil</Text>
    </FadeIn>
  );
}

// Une persona est-elle complète ? (anciennes personas créées avant les descriptions détaillées)
export function isPersonaIncomplete(p: { appearance?: string; personality?: string; backstory?: string } | undefined): boolean {
  return !!p && (!p.appearance?.trim() || !p.personality?.trim() || !p.backstory?.trim());
}

const s = StyleSheet.create({
  form: { width: "100%", maxWidth: 440, gap: 18 },
  draft: { flexDirection: "row", alignItems: "center", gap: 10, padding: 12, borderRadius: 14, backgroundColor: "#2a2216", borderWidth: 1, borderColor: "#4a3a1e" },
  labelRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  magic: { minWidth: 30, height: 26, paddingHorizontal: 8, borderRadius: 13, alignItems: "center", justifyContent: "center", backgroundColor: "#2a2216", borderWidth: 1, borderColor: "#4a3a1e" },
  magicAll: { flexDirection: "row", alignItems: "center", gap: 12, padding: 14, borderRadius: 18, backgroundColor: colors.accent },
  magicAllTitle: { color: colors.onAccent, fontWeight: "800", fontSize: 15 },
  magicAllHint: { color: colors.onAccent, opacity: 0.8, fontSize: 12.5, marginTop: 2 },
  section: { gap: 12, padding: 14, borderRadius: 18, backgroundColor: colors.panel, borderWidth: 1, borderColor: colors.line },
  sectionTitle: { color: colors.text, fontSize: 16, fontWeight: "800" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6, justifyContent: "center" },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.bg },
  chipOn: { borderColor: colors.accent, backgroundColor: "#2a2216" },
  chipText: { color: colors.text, fontSize: 13.5, fontWeight: "600" },
  emoji: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  emojiOn: { backgroundColor: colors.panel2, borderWidth: 1, borderColor: colors.accent },
  color: { width: 30, height: 30, borderRadius: 15 },
  colorOn: { borderWidth: 3, borderColor: colors.text },
});
