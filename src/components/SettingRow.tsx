import { useContext, type ReactNode } from "react";
import { matchesSetting, SettingsFilter } from "../settingsSearch";

// One setting: its name and a one-sentence description on the left, its
// control on the right. `stacked` puts the control under the text instead,
// for lists that need the full width (apps, names and terms).
export default function SettingRow({
  title,
  desc,
  stacked = false,
  children,
}: {
  title: string;
  desc: ReactNode;
  stacked?: boolean;
  children?: ReactNode;
}) {
  const { query, group } = useContext(SettingsFilter);
  // Hidden rather than unmounted, so a control keeps what it loaded.
  const shown = matchesSetting(query, title, typeof desc === "string" ? desc : "", group);
  return (
    <div className={stacked ? "setting-row setting-row--stacked" : "setting-row"} data-setting-row hidden={!shown}>
      <div className="setting-row__text">
        <h3 className="setting-item__name">{title}</h3>
        <p className="setting-item__desc">{desc}</p>
      </div>
      {children}
    </div>
  );
}
