// The sensors over the belt: a body with its name for each and, with the coverage shown, the
// pyramid it sees down to its footprint.

import { memo, useEffect, useMemo } from "react";
import * as THREE from "three";
import { TOKENS } from "../../lib/theme";
import type { ResolvedTheme } from "../../state/store";
import { sensorColor } from "../sensors";
import { DASH_MM, GAP_MM } from "./Floor";
import { bodySize } from "./geometry";
import { Label } from "./Label";
import { ownNamePlace, sensorName, TITLE_PX, type Spot } from "./layout";

/** How strong the faces of a pyramid and its edges are. */
const FACE_OPACITY: Record<ResolvedTheme, number> = { light: 0.035, dark: 0.06 };
const EDGE_OPACITY = 0.45;

interface Props {
  /** Each sensor's place across the belt (mm). */
  sx: number[];
  /** Half the side of a footprint, and the height of the sensors over the belt (mm). */
  half: number;
  h: number;
  coverage: boolean;
  theme: ResolvedTheme;
  /** Where the names stand in the view in force; without it, over their bodies. */
  names?: Spot[];
}

/** The body and its edges, around the sensor's place. */
function bodyShape(half: number) {
  const { side, height } = bodySize(half);
  const body = new THREE.BoxGeometry(side, side, height);
  return { body, bodyEdges: new THREE.EdgesGeometry(body) };
}

/** The pyramid from (0, 0, `h`) to the footprint's corners: its four faces, and its four edges for dashes. */
function pyramidShape(half: number, h: number) {
  const corners = [[-half, -half, 0], [half, -half, 0], [half, half, 0], [-half, half, 0]];
  const faces = new THREE.BufferGeometry();
  faces.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, h, ...corners.flat()], 3));
  faces.setIndex([0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 1]);
  const edges = new THREE.BufferGeometry();
  edges.setAttribute("position", new THREE.Float32BufferAttribute(corners.flatMap((c) => [0, 0, h, ...c]), 3));
  new THREE.LineSegments(edges).computeLineDistances();
  return { faces, edges };
}

/** Drawn again only when one of its props changes, not with every snapshot. */
export const Sensors = memo(function Sensors({ sx, half, h, coverage, theme, names }: Props) {
  const { chrome, line } = TOKENS[theme];
  // The sensors are alike: they share their shapes.
  const { body, bodyEdges } = useMemo(() => bodyShape(half), [half]);
  const { faces, edges } = useMemo(() => pyramidShape(half, h), [half, h]);
  useEffect(
    () => () => {
      body.dispose();
      bodyEdges.dispose();
    },
    [body, bodyEdges],
  );
  useEffect(
    () => () => {
      faces.dispose();
      edges.dispose();
    },
    [faces, edges],
  );

  return sx.map((x, s) => {
    const colour = sensorColor(s, theme);
    const { at, anchor } = names?.[s] ?? ownNamePlace(x, half, h);
    return (
      <group key={s}>
        <mesh name={`sensor-body-${s + 1}`} geometry={body} position={[x, 0, h]}>
          <meshStandardMaterial color={colour} />
          <lineSegments geometry={bodyEdges}>
            <lineBasicMaterial color={line} />
          </lineSegments>
        </mesh>
        <Label
          name={`sensor-label-${s + 1}`}
          text={sensorName(s)}
          at={at}
          px={TITLE_PX}
          bold
          colour={colour}
          halo={chrome}
          anchor={anchor}
        />
        {coverage && (
          <group name={`coverage-${s + 1}`} position={[x, 0, 0]}>
            <mesh geometry={faces}>
              <meshBasicMaterial
                color={colour}
                transparent
                opacity={FACE_OPACITY[theme]}
                side={THREE.DoubleSide}
                depthWrite={false}
              />
            </mesh>
            <lineSegments geometry={edges}>
              <lineDashedMaterial color={colour} transparent opacity={EDGE_OPACITY} dashSize={DASH_MM} gapSize={GAP_MM} />
            </lineSegments>
          </group>
        )}
      </group>
    );
  });
});
