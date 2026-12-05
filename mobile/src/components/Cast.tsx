import { Text, View } from "react-native";
import { useCharacters } from "../lib/store";
import { colors } from "../lib/theme";
import { Avatar, styles as ui } from "./ui";

// Rangée d'avatars superposés (casting d'une histoire).
export function Cast({ ids, size = 28 }: { ids: string[]; size?: number }) {
  const chars = useCharacters();
  const list = ids.map((id) => chars.find((c) => c.id === id)).filter((c) => c !== undefined);
  return (
    <View style={{ flexDirection: "row" }}>
      {list.slice(0, 6).map((c, i) => (
        <View key={c.id} style={{ marginLeft: i ? -size * 0.3 : 0, borderWidth: 2, borderColor: colors.panel, borderRadius: size }}>
          <Avatar info={c} size={size} />
        </View>
      ))}
      {list.length > 6 && <Text style={[ui.muted, { alignSelf: "center", marginLeft: 6 }]}>+{list.length - 6}</Text>}
    </View>
  );
}
