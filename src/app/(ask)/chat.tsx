import { Redirect } from "expo-router";

/** The old Chat tab (/chat) is now the Ask tab. */
export default function OldChatTab() {
  return <Redirect href={"/ask" as never} />;
}
