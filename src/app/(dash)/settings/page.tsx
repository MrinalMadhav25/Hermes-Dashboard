import { SettingsView } from "@/components/settings-view";
import { signOutAction } from "../../actions";

export default function SettingsPage() {
  return <SettingsView signOutAction={signOutAction} />;
}
