import * as Haptics from "expo-haptics";
import { Platform } from "react-native";

// Retours tactiles légers (sans effet sur le web).
const enabled = Platform.OS !== "web";

export const haptic = {
  tap: () => enabled && void Haptics.selectionAsync().catch(() => {}),
  light: () => enabled && void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {}),
  medium: () => enabled && void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {}),
  success: () => enabled && void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {}),
};
