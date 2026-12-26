// The profile across the belt, with its area in the title row.

import { Card } from "../../components/Card";
import { UNITS, type Unit } from "../../lib/units";
import { Profile } from "../../panels/Profile";
import { useApp } from "../../state/store";

export function ProfileCard({ className = "" }: { className?: string }) {
  const unit = useApp((s) => s.settings?.units ?? s.snapshot?.unit);
  const area = useApp((s) => s.snapshot && `${s.snapshot.kpis.texts.profile} ${UNITS[s.snapshot.unit as Unit].area[0]}`);
  return (
    <Card
      id="profile"
      page="live"
      title="Profile across the belt"
      subtitle={unit && `max height, ${unit}`}
      className={`short:gap-1 short:py-1.5 ${className}`}
      actions={area && <span title="area under the profile" className="num text-xs text-muted">{area}</span>}
    >
      <Profile />
    </Card>
  );
}
