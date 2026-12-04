import * as ImagePicker from "expo-image-picker";
import { Platform } from "react-native";
import { API_BASE, api } from "./api";

// Un avatar est un emoji, ou une image téléversée (/uploads/…).
export function isImage(v: string | undefined): v is string {
  return !!v && (v.startsWith("/uploads/") || v.startsWith("http") || v.startsWith("data:image"));
}

// URL complète d'une image stockée sur le serveur.
export function imageUri(v: string): string {
  return v.startsWith("/uploads/") ? `${API_BASE}${v}` : v;
}

// Ouvre la galerie, envoie l'image choisie au serveur et renvoie son URL (ou null si annulé).
export async function pickAndUpload(opts: { square?: boolean } = {}): Promise<string | null> {
  if (Platform.OS !== "web") {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) throw new Error("Autorise l'accès aux photos dans les réglages du téléphone.");
  }
  const res = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images"],
    allowsEditing: !!opts.square && Platform.OS !== "web", // recadrage carré pour les avatars (natif)
    aspect: opts.square ? [1, 1] : undefined,
    quality: 0.7,
    base64: true,
  });
  if (res.canceled || !res.assets?.length) return null;
  const a = res.assets[0];
  const dataUrl = a.base64 ? `data:${a.mimeType || "image/jpeg"};base64,${a.base64}` : a.uri.startsWith("data:") ? a.uri : null;
  if (!dataUrl) throw new Error("Impossible de lire cette image.");
  const { url } = await api.upload(dataUrl);
  return url;
}
