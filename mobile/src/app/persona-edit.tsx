import { router, useLocalSearchParams } from "expo-router";
import { KeyboardAvoidingView, Platform, ScrollView } from "react-native";
import { PersonaForm } from "../components/PersonaForm";
import { TopBar, styles as ui } from "../components/ui";

// Modifier une persona existante (physique, personnalité, histoire, champs de l'univers).
export default function PersonaEdit() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const back = () => (router.canGoBack() ? router.back() : router.replace("/me"));
  return (
    <KeyboardAvoidingView style={ui.screen} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <TopBar title="Ma persona" subtitle="Physique, personnalité, histoire…" back />
      <ScrollView contentContainerStyle={{ padding: 14, paddingBottom: 60, alignItems: "center" }} keyboardShouldPersistTaps="handled">
        <PersonaForm personaId={id} onDone={back} onCancel={back} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
