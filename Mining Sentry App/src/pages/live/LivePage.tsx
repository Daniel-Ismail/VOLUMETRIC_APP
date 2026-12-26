// The Live page: the key figures, the belt in 3D, from above and in profile, the sensors and
// the last events.

import { useApp } from "../../state/store";
import { PageGrid } from "../PageGrid";
import { FigureStrip } from "./FigureStrip";
import { ProfileCard } from "./ProfileCard";
import { RecentCard } from "./RecentCard";
import { SensorsCard } from "./SensorsCard";
import { TopViewCard } from "./TopViewCard";
import { View3DCard } from "./View3DCard";

/**
 * The rows: figures, from above, profile, sensors, events. The 3D card stands beside the middle three.
 * The smallest profile leaves room for a tracking warning on the card above it.
 */
const GRID =
  "grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)] " +
  "grid-rows-[max-content_minmax(min-content,2fr)_minmax(124px,1fr)_max-content_max-content] " +
  "short:gap-y-2 short:grid-rows-[max-content_minmax(min-content,2fr)_minmax(104px,1fr)_max-content_max-content]";

export function LivePage() {
  const maximised = useApp((s) => s.maximised.live !== undefined);
  return (
    <PageGrid className={GRID}>
      <div className={`col-span-full ${maximised ? "hidden" : ""}`}>
        <FigureStrip />
      </div>
      {/* Its canvas keeps the height it was given: it takes no part in the height of the rows. */}
      <View3DCard className="row-span-3 contain-size" />
      <TopViewCard />
      <ProfileCard />
      <SensorsCard />
      <RecentCard className="col-span-full" />
    </PageGrid>
  );
}
