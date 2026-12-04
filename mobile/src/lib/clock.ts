import { create } from "zustand";
import { useStore } from "./store";

// Horloge partagée (heure serveur) : fait apparaître commentaires et messages à leur heure.
export const useClockStore = create<{ now: number }>(() => ({ now: Date.now() }));

export function tick() {
  useClockStore.setState({ now: Date.now() + useStore.getState().offset });
}

export function useClock(): number {
  return useClockStore((s) => s.now);
}
