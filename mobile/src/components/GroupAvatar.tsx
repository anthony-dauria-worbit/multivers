import { View } from "react-native";
import { useCharacters } from "../lib/store";
import { colors } from "../lib/theme";
import { Avatar } from "./ui";

export function GroupAvatar({ ids, size = 48 }: { ids: string[]; size?: number }) {
  const chars = useCharacters();
  const members = ids.map((id) => chars.find((c) => c.id === id)).filter((c) => c !== undefined).slice(0, 2);
  if (members.length < 2) return members[0] ? <Avatar info={members[0]} size={size} /> : null;
  const small = size * 0.66;
  return (
    <View style={{ width: size, height: size }}>
      <View style={{ position: "absolute", top: 0, left: 0 }}>
        <Avatar info={members[0]} size={small} />
      </View>
      <View style={{ position: "absolute", bottom: 0, right: 0, borderWidth: 2, borderColor: colors.bg, borderRadius: small }}>
        <Avatar info={members[1]} size={small} />
      </View>
    </View>
  );
}
