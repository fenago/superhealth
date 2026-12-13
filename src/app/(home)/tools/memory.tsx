import { Redirect } from "expo-router";

/** Health memory moved into the You tab (every fact, editable, with where it came from). Old links land there. */
export default function MemoryMoved() {
  return <Redirect href={"/you" as never} />;
}
