import { Redirect } from "expo-router";

/** /map: the health map is now the top of My Care (/you). */
export default function OldMapTab() {
  return <Redirect href={"/you" as never} />;
}
