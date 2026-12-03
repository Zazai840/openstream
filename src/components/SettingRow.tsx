import type { ReactNode } from "react";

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
  return (
    <div className={stacked ? "setting-row setting-row--stacked" : "setting-row"}>
      <div className="setting-row__text">
        <h3 className="setting-item__name">{title}</h3>
        <p className="setting-item__desc">{desc}</p>
      </div>
      {children}
    </div>
  );
}
